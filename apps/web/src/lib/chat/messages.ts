/**
 * The one write path for conversation messages: visitor, AI and agent.
 *
 * `seq` is assigned and the row inserted in ONE transaction. Clients page with "everything
 * after seq N", so a reader must never see message 6 before message 5 exists — it would move
 * its cursor past 5 and never ask for it again (CLAUDE.md rule 7). The `$inc` takes the
 * conversation's write lock, so concurrent senders queue behind each other and rows become
 * visible in seq order.
 */
import { scheduleUnansweredAlert } from '@chatninja/core';
import { Conversation, Message, mongoose } from '@chatninja/db';
import { DEFAULT_UNANSWERED_MINUTES, type ConversationDocument } from '@chatninja/db/models';
import { logger } from '@chatninja/shared';
import type { ClientSession, Types } from 'mongoose';

import type { BotRecord } from '@/lib/bots/serialize';

export interface MessageCitation {
  chunkId: string;
  documentId: string;
  title: string | null;
  url: string | null;
  snippet: string;
  score: number;
}

/** Whether a person, rather than the AI, answers this conversation. */
export function needsHuman(bot: Pick<BotRecord, 'aiEnabled'>, state: string): boolean {
  return bot.aiEnabled !== true || state === 'handoff';
}

export function alertSettings(bot: Pick<BotRecord, 'handoff'>): {
  enabled: boolean;
  afterMinutes: number;
} {
  return {
    enabled: bot.handoff?.unanswered?.enabled !== false,
    afterMinutes: bot.handoff?.unanswered?.afterMinutes ?? DEFAULT_UNANSWERED_MINUTES,
  };
}

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 11000;
}

async function inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}

interface NewMessage {
  conversationId: Types.ObjectId;
  botId: Types.ObjectId;
  from: 'visitor' | 'ai' | 'agent';
  content: string;
  clientMsgId?: string | null;
  authorId?: Types.ObjectId | null;
  citations?: MessageCitation[];
  model?: string | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
  cacheHit?: boolean;
  latencyMs?: number | null;
}

type StoredConversation = ConversationDocument & { _id: Types.ObjectId };

async function insertWithSeq(
  message: NewMessage,
  session: ClientSession,
  options: { onlyIf?: Record<string, unknown>; set?: Record<string, unknown> } = {},
): Promise<{ id: string; seq: number; createdAt: Date; conversation: StoredConversation } | null> {
  const conversation = await Conversation.findOneAndUpdate(
    { _id: message.conversationId, ...options.onlyIf },
    {
      $inc: { seqCounter: 1 },
      $set: {
        lastMessageAt: new Date(),
        lastText: message.content.slice(0, 500),
        ...options.set,
      },
    },
    { returnDocument: 'after', session },
  ).lean();
  if (!conversation) return null;

  const [row] = await Message.create(
    [
      {
        conversationId: message.conversationId,
        botId: message.botId,
        seq: conversation.seqCounter,
        from: message.from,
        type: 'text',
        content: message.content,
        ...(message.clientMsgId ? { clientMsgId: message.clientMsgId } : {}),
        authorId: message.authorId ?? null,
        citations: message.citations ?? [],
        model: message.model ?? null,
        tokensIn: message.tokensIn ?? null,
        tokensOut: message.tokensOut ?? null,
        cacheHit: message.cacheHit ?? false,
        latencyMs: message.latencyMs ?? null,
      },
    ],
    { session },
  );
  return {
    id: row!._id.toHexString(),
    seq: conversation.seqCounter,
    createdAt: row!.createdAt,
    conversation,
  };
}

/**
 * Stores the AI's answer, unless a person took the conversation over while it was being
 * generated — then it returns null and the answer is discarded (docs/12: "Agent message
 * interrupts an in-flight AI stream"). The state check is part of the write, so there is no
 * gap for an agent's reply to land in.
 */
export async function appendAiMessage(
  message: Omit<NewMessage, 'from' | 'clientMsgId' | 'authorId'>,
): Promise<{ id: string; seq: number } | null> {
  return inTransaction((session) =>
    insertWithSeq({ ...message, from: 'ai' }, session, {
      onlyIf: { state: { $ne: 'handoff' } },
    }),
  );
}

/**
 * Stores a visitor message and, when a person has to answer it, marks it unread and arms the
 * unanswered email. Sending the same `clientMsgId` again returns the stored message.
 */
export async function appendVisitorMessage(options: {
  bot: BotRecord;
  conversationId: Types.ObjectId;
  content: string;
  clientMsgId: string | null;
}): Promise<{ id: string; seq: number; state: string; duplicate: boolean }> {
  const { bot, conversationId, content, clientMsgId } = options;
  const alert = alertSettings(bot);

  const existing = async (): Promise<{
    id: string;
    seq: number;
    state: string;
    duplicate: boolean;
  } | null> => {
    if (!clientMsgId) return null;
    const row = await Message.findOne({ conversationId, clientMsgId, from: 'visitor' }).lean();
    if (!row) return null;
    const conversation = await Conversation.findById(conversationId).select('state').lean();
    return {
      id: row._id.toHexString(),
      seq: row.seq,
      state: conversation?.state ?? 'open',
      duplicate: true,
    };
  };

  const already = await existing();
  if (already) return already;

  let stored: { id: string; seq: number; state: string; armed: boolean };
  try {
    stored = await inTransaction(async (session) => {
      const row = await insertWithSeq(
        { conversationId, botId: bot._id, from: 'visitor', content, clientMsgId },
        session,
      );
      if (!row) throw new Error('conversation disappeared');

      // Writing to a closed conversation reopens it (docs/12 § States, X7).
      const state = row.conversation.state === 'closed' ? 'open' : row.conversation.state;
      const human = needsHuman(bot, state);
      const armed = human && alert.enabled && (row.conversation.pendingAlertSeq ?? null) === null;
      if (human || state !== row.conversation.state) {
        await Conversation.updateOne(
          { _id: conversationId },
          {
            $set: { state, ...(armed ? { pendingAlertSeq: row.seq } : {}) },
            ...(human ? { $inc: { unreadForAgents: 1 } } : {}),
          },
          { session },
        );
      }
      return { id: row.id, seq: row.seq, state, armed };
    });
  } catch (error) {
    // Two copies of one retry racing: the unique index let one through; return that one.
    const winner = isDuplicateKey(error) ? await existing() : null;
    if (winner) return winner;
    throw error;
  }

  if (stored.armed) await scheduleAlert(bot, conversationId, stored.seq);
  return { id: stored.id, seq: stored.seq, state: stored.state, duplicate: false };
}

/** Arms the unanswered email for a conversation that has just been handed to a person. */
export async function armUnansweredAlert(
  bot: BotRecord,
  conversationId: Types.ObjectId,
  seq: number,
): Promise<void> {
  if (!alertSettings(bot).enabled) return;
  const claimed = await Conversation.updateOne(
    { _id: conversationId, pendingAlertSeq: null },
    { $set: { pendingAlertSeq: seq } },
  );
  if (claimed.modifiedCount === 1) await scheduleAlert(bot, conversationId, seq);
}

async function scheduleAlert(
  bot: BotRecord,
  conversationId: Types.ObjectId,
  seq: number,
): Promise<void> {
  try {
    await scheduleUnansweredAlert(
      { conversationId: conversationId.toHexString(), botId: bot._id.toHexString(), seq },
      alertSettings(bot).afterMinutes,
    );
  } catch (error) {
    // The visitor's message is already stored, so the turn must not fail. Disarm, so their
    // next message tries again rather than finding an alert that will never fire.
    logger().error({ err: error, conversationId }, 'could not schedule the unanswered alert');
    await Conversation.updateOne(
      { _id: conversationId, pendingAlertSeq: seq },
      { $set: { pendingAlertSeq: null } },
    );
  }
}

/**
 * Stores a person's reply and takes the conversation over from the AI. Replying is also what
 * cancels the pending unanswered email and clears the unread count.
 */
export async function appendAgentMessage(options: {
  conversationId: Types.ObjectId;
  botId: Types.ObjectId;
  authorId: Types.ObjectId;
  content: string;
  clientMsgId: string;
}): Promise<{ id: string; seq: number; createdAt: Date }> {
  const existing = async () => {
    const row = await Message.findOne({
      conversationId: options.conversationId,
      clientMsgId: options.clientMsgId,
      from: 'agent',
    }).lean();
    return row ? { id: row._id.toHexString(), seq: row.seq, createdAt: row.createdAt } : null;
  };

  const already = await existing();
  if (already) return already;

  try {
    const row = await inTransaction((session) =>
      insertWithSeq({ ...options, from: 'agent' }, session, {
        set: { state: 'handoff', unreadForAgents: 0, pendingAlertSeq: null },
      }),
    );
    if (!row) throw new Error('conversation disappeared');
    return { id: row.id, seq: row.seq, createdAt: row.createdAt };
  } catch (error) {
    const winner = isDuplicateKey(error) ? await existing() : null;
    if (winner) return winner;
    throw error;
  }
}
