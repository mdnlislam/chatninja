/**
 * One visitor turn. docs/06-retrieval-generation.md § Flow.
 *
 * Yields SSE-shaped events. The HTTP route serializes them; tests drain the iterator.
 */
import {
  applyPostCheck,
  assemblePrompt,
  containsIdentifiedData,
  decideHandoff,
  enqueue,
  fitToBudget,
  isEmbeddingDim,
  parseCitations,
  readAnswerCache,
  retrieve,
  writeAnswerCache,
  type EmbeddingDim,
  type HandoffReason,
  type KnowledgeChunk,
  type RetrieveResult,
  type Strictness,
} from '@chatninja/core';
import { Bot, Conversation, Message, Source, requireAccountId } from '@chatninja/db';
import {
  chat as defaultChat,
  contextWindowFor,
  embed as defaultEmbed,
  isProviderError,
  resolveKey as defaultResolveKey,
  trialMessagesUsed,
  TrialExhaustedError,
  type ChatMessage,
  type ResolvedKey,
} from '@chatninja/llm';
import { env, logger } from '@chatninja/shared';
import type { Types } from 'mongoose';

export type ChatEvent =
  | { event: 'token'; text: string }
  /** Swap everything streamed so far for `text` (the post-checked answer). */
  | { event: 'replace'; text: string }
  | { event: 'citations'; citations: CachedCitation[] }
  /**
   * Every chunk retrieval considered, with its score — the "why this answer" panel of
   * docs/09 § Bots → Playground. Emitted ONLY when the caller asked for it and holds a
   * dashboard session, because it exposes knowledge-base content that was retrieved but not
   * cited, which a widget visitor has no business seeing.
   */
  | { event: 'retrieval'; chunks: RetrievalDebugChunk[]; grounded: boolean }
  | { event: 'done'; messageId: string; seq: number; tokens: number; cacheHit: boolean }
  | { event: 'error'; code: string; message: string }
  | { event: 'handoff'; reason: string };

export interface RetrievalDebugChunk {
  chunkId: string;
  documentId: string;
  title: string | null;
  url: string | null;
  score: number;
  authoritative: boolean;
  content: string;
}

interface CachedCitation {
  chunkId: string;
  documentId: string;
  title: string | null;
  url: string | null;
  snippet: string;
  score: number;
}

export interface ChatTurnInput {
  botId: string;
  sid: string;
  message: string;
  clientMsgId?: string | null;
  pageUrl?: string | null;
  strictness?: Strictness | null;
  channel?: 'widget' | 'hosted' | 'api';
  /** Playground only, and gated on a session by the route. */
  debug?: boolean;
}

let chatImpl = defaultChat;
let embedImpl = defaultEmbed;
let resolveChatKey = defaultResolveKey;

export function setChatGateway(next?: {
  chat?: typeof defaultChat;
  embed?: typeof defaultEmbed;
  resolveKey?: typeof defaultResolveKey;
}): void {
  chatImpl = next?.chat ?? defaultChat;
  embedImpl = next?.embed ?? defaultEmbed;
  resolveChatKey = next?.resolveKey ?? defaultResolveKey;
}

function toCitation(chunk: KnowledgeChunk): CachedCitation {
  return {
    chunkId: chunk.chunkId,
    documentId: chunk.documentId,
    title: chunk.title ?? chunk.heading ?? null,
    url: chunk.url ?? null,
    snippet: chunk.content.slice(0, 240),
    score: chunk.score,
  };
}

async function appendMessage(options: {
  conversationId: Types.ObjectId;
  botId: Types.ObjectId;
  from: 'visitor' | 'ai';
  content: string;
  clientMsgId?: string | null;
  citations?: CachedCitation[];
  model?: string | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
  cacheHit?: boolean;
  latencyMs?: number | null;
}): Promise<{ id: string; seq: number }> {
  const updated = await Conversation.findByIdAndUpdate(
    options.conversationId,
    {
      $inc: { seqCounter: 1 },
      $set: { lastMessageAt: new Date(), lastText: options.content.slice(0, 500) },
    },
    { returnDocument: 'after' },
  );
  if (!updated) throw new Error('conversation disappeared');
  const seq = updated.seqCounter;
  const [row] = await Message.create([
    {
      conversationId: options.conversationId,
      botId: options.botId,
      seq,
      from: options.from,
      type: 'text',
      content: options.content,
      ...(options.clientMsgId ? { clientMsgId: options.clientMsgId } : {}),
      citations: options.citations ?? [],
      model: options.model ?? null,
      tokensIn: options.tokensIn ?? null,
      tokensOut: options.tokensOut ?? null,
      cacheHit: options.cacheHit ?? false,
      latencyMs: options.latencyMs ?? null,
    },
  ]);
  return { id: row!._id.toHexString(), seq };
}

async function loadHistory(conversationId: Types.ObjectId): Promise<ChatMessage[]> {
  const rows = await Message.find({ conversationId, from: { $in: ['visitor', 'ai'] } })
    .sort({ seq: -1 })
    .limit(8)
    .lean();
  return rows.reverse().map((row) => ({
    role: row.from === 'visitor' ? ('user' as const) : ('assistant' as const),
    content: row.content,
  }));
}

/**
 * Moves the conversation to `handoff` and tells the customer. docs/10 § Behavior.
 *
 * The notification is enqueued rather than sent inline: Slack and Resend are third parties
 * on the visitor's critical path, and a 3-second Slack timeout must not become 3 seconds
 * of silence before the first token. H1's "within 10 s" is comfortably a queue hop.
 *
 * `aiSuppressed` is not a separate field — docs/04 lists one, but `state === 'handoff'` is
 * already the single source of truth the next turn reads, and two flags that must agree is
 * a bug waiting to happen. Recorded in DECISIONS-LOG.md.
 */
async function enterHandoff(options: {
  conversationId: Types.ObjectId;
  botId: Types.ObjectId;
  reason: HandoffReason;
}): Promise<void> {
  const claimed = await Conversation.findOneAndUpdate(
    // Compare-and-set on the state: two rapid messages must not enqueue two notifications.
    { _id: options.conversationId, state: { $ne: 'handoff' } },
    { $set: { state: 'handoff', handoffAt: new Date() } },
  ).setOptions({ returnDocument: 'after', lean: true });
  if (!claimed) return;

  await enqueue('notify.handoff', {
    conversationId: options.conversationId.toHexString(),
    botId: options.botId.toHexString(),
    reason: options.reason,
  });
}

/** Whether the bot's last answer in this conversation was the fallback (docs/10 trigger 2). */
async function previousAnswerWasFallback(
  conversationId: Types.ObjectId,
  fallbackText: string,
): Promise<boolean> {
  const last = await Message.findOne({ conversationId, from: 'ai' })
    .sort({ seq: -1 })
    .select('content')
    .lean();
  return last?.content.trim() === fallbackText.trim();
}

export async function* runChatTurn(input: ChatTurnInput): AsyncGenerator<ChatEvent> {
  const startedAt = Date.now();
  const bot = await Bot.findById(input.botId).lean();
  if (!bot) {
    yield { event: 'error', code: 'not_found', message: 'Bot not found' };
    return;
  }

  const strictness: Strictness = input.strictness ?? bot.strictness ?? 'balanced';
  const fallbackText =
    bot.fallbackText && bot.fallbackText.trim() !== ''
      ? bot.fallbackText
      : "I don't have that in my knowledge base yet.";
  const contentVersion = bot.contentVersion ?? 0;
  const cacheOn = bot.cache?.enabled !== false && !containsIdentifiedData(input.message);

  if (input.clientMsgId) {
    const existing = await Message.findOne({
      clientMsgId: input.clientMsgId,
      from: 'visitor',
    }).lean();
    if (existing) {
      const reply = await Message.findOne({
        conversationId: existing.conversationId,
        seq: existing.seq + 1,
        from: 'ai',
      }).lean();
      if (reply) {
        yield { event: 'token', text: reply.content };
        yield {
          event: 'citations',
          citations: (reply.citations ?? []).map((c) => ({
            chunkId: c.chunkId,
            documentId: c.documentId,
            title: c.title ?? null,
            url: c.url ?? null,
            snippet: c.snippet,
            score: c.score,
          })),
        };
        yield {
          event: 'done',
          messageId: reply._id.toHexString(),
          seq: reply.seq,
          tokens: reply.tokensOut ?? 0,
          cacheHit: true,
        };
        return;
      }
    }
  }

  let conversation = await Conversation.findOne({ botId: bot._id, visitorSid: input.sid });
  if (!conversation) {
    try {
      const created = await Conversation.create([
        {
          botId: bot._id,
          channel: input.channel ?? 'api',
          visitorSid: input.sid,
          pageUrl: input.pageUrl ?? null,
          lastMessageAt: new Date(),
        },
      ]);
      conversation = created[0] ?? null;
    } catch {
      conversation = await Conversation.findOne({ botId: bot._id, visitorSid: input.sid });
    }
  }
  if (!conversation) {
    yield { event: 'error', code: 'internal', message: 'Could not open a conversation' };
    return;
  }

  const visitorMessage = await appendMessage({
    conversationId: conversation._id,
    botId: bot._id,
    from: 'visitor',
    content: input.message,
    clientMsgId: input.clientMsgId ?? null,
  });

  const triggers = {
    onRequest: bot.handoff?.triggers?.onRequest !== false,
    onDoubleFallback: bot.handoff?.triggers?.onDoubleFallback !== false,
    keywords: bot.handoff?.triggers?.keywords ?? [],
  };

  /*
   * docs/10 acceptance H3: "Handoff card shown once; subsequent visitor messages stored, no
   * AI replies." The message above is already stored; the turn then ends here, so no
   * provider call is made for a conversation a person now owns. `done` still goes out with
   * no preceding token, which is how the widget knows to stop waiting without drawing an
   * empty reply bubble, and it carries no second handoff event — the card stays shown once.
   */
  if (conversation.state === 'handoff') {
    yield {
      event: 'done',
      messageId: visitorMessage.id,
      seq: visitorMessage.seq,
      tokens: 0,
      cacheHit: false,
    };
    return;
  }

  const immediate = decideHandoff({
    message: input.message,
    triggers,
    previousWasFallback: false,
    currentIsFallback: false,
    alreadyHandedOff: false,
  });
  if (immediate) {
    await enterHandoff({
      conversationId: conversation._id,
      botId: bot._id,
      reason: immediate,
    });
    yield { event: 'handoff', reason: immediate };
    yield {
      event: 'done',
      messageId: visitorMessage.id,
      seq: visitorMessage.seq,
      tokens: 0,
      cacheHit: false,
    };
    return;
  }

  if (cacheOn) {
    const cached = await readAnswerCache(input.botId, input.message, contentVersion, strictness);
    if (cached) {
      yield { event: 'token', text: cached.text };
      yield { event: 'citations', citations: cached.citations };
      const saved = await appendMessage({
        conversationId: conversation._id,
        botId: bot._id,
        from: 'ai',
        content: cached.text,
        citations: cached.citations,
        cacheHit: true,
        latencyMs: Date.now() - startedAt,
      });
      yield { event: 'done', messageId: saved.id, seq: saved.seq, tokens: 0, cacheHit: true };
      return;
    }
  }

  const sourceDim = await Source.findOne({ botId: bot._id, dimensions: { $gt: 0 } })
    .select('dimensions')
    .lean();
  const dim: EmbeddingDim = isEmbeddingDim(sourceDim?.dimensions ?? 1536)
    ? (sourceDim?.dimensions as EmbeddingDim)
    : 1536;
  let retrieved: RetrieveResult = { chunks: [], grounded: false };
  try {
    const embedKey = await resolveChatKey({
      keyId: bot.embeddingKeyId ? String(bot.embeddingKeyId) : null,
      kind: 'embedding',
      allowTrial: false,
    });
    const embedded = await embedImpl(
      { texts: [input.message], model: bot.embeddingModel ?? 'text-embedding-3-small' },
      embedKey,
      { kind: 'embed', botId: input.botId },
    );
    const dense = embedded.vectors[0] ?? [];
    retrieved = await retrieve({
      botId: input.botId,
      query: input.message,
      dense,
      dim,
      strictness,
    });
  } catch (error) {
    logger().warn({ err: error }, 'retrieval failed; answering without knowledge');
  }

  if (input.debug === true) {
    yield {
      event: 'retrieval',
      grounded: retrieved.grounded,
      chunks: retrieved.chunks.map((chunk) => ({
        chunkId: chunk.chunkId,
        documentId: chunk.documentId,
        title: chunk.title ?? chunk.heading ?? null,
        url: chunk.url ?? null,
        score: chunk.score,
        authoritative: chunk.authoritative === true,
        content: chunk.content.slice(0, 600),
      })),
    };
  }

  if (strictness === 'strict' && !retrieved.grounded) {
    // Read BEFORE this turn's fallback is written, or it would compare against itself.
    const repeated = await previousAnswerWasFallback(conversation._id, fallbackText);
    const saved = await appendMessage({
      conversationId: conversation._id,
      botId: bot._id,
      from: 'ai',
      content: fallbackText,
      latencyMs: Date.now() - startedAt,
    });
    yield { event: 'token', text: fallbackText };
    yield { event: 'citations', citations: [] };
    yield { event: 'done', messageId: saved.id, seq: saved.seq, tokens: 0, cacheHit: false };

    if (triggers.onDoubleFallback && repeated) {
      await enterHandoff({
        conversationId: conversation._id,
        botId: bot._id,
        reason: 'double_fallback',
      });
      yield { event: 'handoff', reason: 'double_fallback' };
    }
    return;
  }

  const previousWasFallback = await previousAnswerWasFallback(conversation._id, fallbackText);

  const history = await loadHistory(conversation._id);
  const fitted = fitToBudget(
    {
      systemPrompt: bot.systemPrompt,
      fallbackText,
      chunks: retrieved.chunks,
      history: history.slice(0, -1),
      userMessage: input.message,
      strictness,
      language: bot.language,
    },
    contextWindowFor(bot.model ?? 'gpt-4o-mini'),
  );
  const assembled = assemblePrompt(fitted);

  let key: ResolvedKey;
  try {
    key = await resolveChatKey({
      keyId: bot.chatKeyId ? String(bot.chatKeyId) : null,
      kind: 'chat',
      allowTrial: true,
    });
  } catch (error) {
    if (error instanceof TrialExhaustedError) {
      yield { event: 'error', code: 'trial_exhausted', message: error.message };
      return;
    }
    /*
     * A bot with no chat key, a deleted key, or a deployment with no trial key configured
     * all land here. Re-throwing used to kill the SSE stream from inside the ReadableStream's
     * `pull`, AFTER the response headers had gone out — so the visitor's connection simply
     * died with no `error` frame, and the widget waited forever on a bot that was never
     * going to answer. It is a configuration problem, and it has to be said out loud.
     */
    if (isProviderError(error)) {
      yield { event: 'error', code: error.code, message: error.visitorMessage };
      return;
    }
    throw error;
  }

  if (key.trial) {
    const used = await trialMessagesUsed(requireAccountId('trial cap'));
    if (used >= env().TRIAL_MESSAGE_CAP) {
      yield {
        event: 'error',
        code: 'trial_exhausted',
        message: new TrialExhaustedError(env().TRIAL_MESSAGE_CAP).message,
      };
      return;
    }
  }

  let raw = '';
  let tokens = 0;
  try {
    for await (const delta of chatImpl(
      {
        messages: assembled.messages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        model: bot.model ?? 'gpt-4o-mini',
        temperature: bot.temperature ?? 0.3,
      },
      key,
      { kind: 'chat', botId: input.botId, conversationId: conversation._id.toHexString() },
    )) {
      if (delta.text) {
        raw += delta.text;
        /*
         * Under Strict nothing the model says reaches the visitor until it has passed the
         * citation check (rule 4: citations or fallback, never a guess). Streaming it and
         * correcting afterwards would still show the guess for the length of the answer.
         * The other modes stream live and are corrected with a `replace` if the check
         * changes anything.
         */
        if (strictness !== 'strict') yield { event: 'token', text: delta.text };
      }
      if (delta.usage) tokens = delta.usage.tokensIn + delta.usage.tokensOut;
    }
  } catch (error) {
    if (error instanceof TrialExhaustedError) {
      yield { event: 'error', code: 'trial_exhausted', message: error.message };
      return;
    }
    if (isProviderError(error)) {
      yield { event: 'error', code: error.code, message: error.visitorMessage };
      return;
    }
    throw error;
  }

  const parsed = parseCitations(raw, retrieved.chunks);
  const checked = applyPostCheck(
    parsed.text,
    parsed.cited,
    strictness,
    retrieved.grounded,
    fallbackText,
  );
  const citations = checked.cited.map(toCitation);

  if (strictness === 'strict') {
    yield { event: 'token', text: checked.text };
  } else if (checked.text !== raw) {
    yield { event: 'replace', text: checked.text };
  }

  yield { event: 'citations', citations };
  const saved = await appendMessage({
    conversationId: conversation._id,
    botId: bot._id,
    from: 'ai',
    content: checked.text,
    citations,
    model: bot.model ?? 'gpt-4o-mini',
    tokensOut: tokens,
    cacheHit: false,
    latencyMs: Date.now() - startedAt,
  });

  /*
   * A fallback is never cached. Caching it would pin "I don't know" to that question for
   * `ttlHours` — and worse, hide the double-fallback trigger, because a cache hit returns
   * before the handoff check ever runs. `contentVersion` would eventually clear it, but
   * only if the customer adds content; a question phrased slightly off never does.
   */
  if (cacheOn && checked.text.trim() !== fallbackText.trim()) {
    await writeAnswerCache(
      input.botId,
      input.message,
      contentVersion,
      strictness,
      { text: checked.text, citations },
      bot.cache?.ttlHours ?? 24,
    );
  }

  yield { event: 'done', messageId: saved.id, seq: saved.seq, tokens, cacheHit: false };

  /*
   * docs/10 trigger 2, checked after the answer rather than before it: whether this turn
   * IS a fallback is only known once applyPostCheck has run, and the visitor still gets the
   * answer — the handoff is an addition to the turn, never a replacement for it.
   */
  if (
    triggers.onDoubleFallback &&
    previousWasFallback &&
    checked.text.trim() === fallbackText.trim()
  ) {
    await enterHandoff({
      conversationId: conversation._id,
      botId: bot._id,
      reason: 'double_fallback',
    });
    yield { event: 'handoff', reason: 'double_fallback' };
  }
}
