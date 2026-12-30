/**
 * The one write path for conversation messages: visitor and agent.
 *
 * `seq` is assigned and the row inserted in ONE transaction. Clients page with "everything
 * after seq N", so a reader must never see message 6 before message 5 exists — it would move
 * its cursor past 5 and never ask for it again (CLAUDE.md rule 7). The `$inc` takes the
 * conversation's write lock, so concurrent senders queue behind each other and rows become
 * visible in seq order.
 */
import { scheduleUnansweredAlert } from '@chatninja/core';
import { Attachment, Conversation, Message, mongoose } from '@chatninja/db';
import { DEFAULT_UNANSWERED_MINUTES, type ConversationDocument } from '@chatninja/db/models';
import { attachmentSummary, isImage, logger, ValidationError } from '@chatninja/shared';
import { Types, type ClientSession } from 'mongoose';

import type { BotRecord } from '@/lib/bots/serialize';
import type { Uploader } from '@/lib/chat/attachments';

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
  from: 'visitor' | 'agent';
  content: string;
  attachmentIds: string[];
  uploader: Uploader;
  clientMsgId?: string | null;
  authorId?: Types.ObjectId | null;
}

type StoredConversation = ConversationDocument & { _id: Types.ObjectId };

const FILES_GONE = 'A file in this message is no longer available. Please attach it again.';

/** The files a message names, in the order given. Someone else's file counts as missing. */
async function loadFiles(message: NewMessage, session: ClientSession) {
  const ids = [...new Set(message.attachmentIds.map((id) => id.toLowerCase()))];
  if (ids.length === 0) return [];
  const rows = await Attachment.find({
    _id: { $in: ids.map((id) => new Types.ObjectId(id)) },
    botId: message.botId,
    ...message.uploader,
    status: 'ready',
  })
    .session(session)
    .lean();
  const byId = new Map(rows.map((row) => [row._id.toHexString(), row]));
  return ids.map((id) => {
    const row = byId.get(id);
    if (!row) throw new ValidationError(FILES_GONE);
    return { _id: row._id, fileKey: row.fileKey, name: row.name, mime: row.mime, size: row.size };
  });
}

async function insertWithSeq(
  message: NewMessage,
  session: ClientSession,
  set: Record<string, unknown> = {},
): Promise<{ id: string; seq: number; createdAt: Date; conversation: StoredConversation } | null> {
  const files = await loadFiles(message, session);
  const conversation = await Conversation.findOneAndUpdate(
    { _id: message.conversationId },
    {
      $inc: { seqCounter: 1 },
      $set: {
        lastMessageAt: new Date(),
        lastText: (message.content || attachmentSummary(files)).slice(0, 500),
        ...set,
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
        type: files.length === 0 ? 'text' : files.every(isImage) ? 'image' : 'file',
        content: message.content,
        attachments: files,
        ...(message.clientMsgId ? { clientMsgId: message.clientMsgId } : {}),
        authorId: message.authorId ?? null,
      },
    ],
    { session },
  );
  if (files.length > 0) {
    // After the insert, so a retry of the same message is recognised as a duplicate first.
    const linked = await Attachment.updateMany(
      { _id: { $in: files.map((file) => file._id) }, status: 'ready', messageId: null },
      {
        $set: {
          messageId: row!._id,
          conversationId: message.conversationId,
          deleteAfter: null,
        },
      },
      { session },
    );
    if (linked.modifiedCount !== files.length) throw new ValidationError(FILES_GONE);
  }
  return {
    id: row!._id.toHexString(),
    seq: conversation.seqCounter,
    createdAt: row!.createdAt,
    conversation,
  };
}

/**
 * Stores a visitor message, marks it unread and arms the unanswered email. Sending the same `clientMsgId` again returns the stored message.
 */
export async function appendVisitorMessage(options: {
  bot: BotRecord;
  conversationId: Types.ObjectId;
  visitorSid: string;
  content: string;
  attachmentIds?: string[];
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
        {
          conversationId,
          botId: bot._id,
          from: 'visitor',
          content,
          attachmentIds: options.attachmentIds ?? [],
          uploader: { visitorSid: options.visitorSid },
          clientMsgId,
        },
        session,
      );
      if (!row) throw new Error('conversation disappeared');

      // Writing to a closed conversation reopens it (docs/12 § States, X7).
      const state = row.conversation.state === 'closed' ? 'open' : row.conversation.state;
      const armed = alert.enabled && (row.conversation.pendingAlertSeq ?? null) === null;
      await Conversation.updateOne(
        { _id: conversationId },
        {
          $set: { state, ...(armed ? { pendingAlertSeq: row.seq } : {}) },
          $inc: { unreadForAgents: 1 },
        },
        { session },
      );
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
 * Stores a person's reply. Replying is also what cancels the pending unanswered email and clears the unread count.
 */
export async function appendAgentMessage(options: {
  conversationId: Types.ObjectId;
  botId: Types.ObjectId;
  authorId: Types.ObjectId;
  content: string;
  attachmentIds?: string[];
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
      insertWithSeq(
        {
          ...options,
          from: 'agent',
          attachmentIds: options.attachmentIds ?? [],
          uploader: { uploadedBy: options.authorId },
        },
        session,
        { state: 'handoff', unreadForAgents: 0, pendingAlertSeq: null },
      ),
    );
    if (!row) throw new Error('conversation disappeared');
    return { id: row.id, seq: row.seq, createdAt: row.createdAt };
  } catch (error) {
    const winner = isDuplicateKey(error) ? await existing() : null;
    if (winner) return winner;
    throw error;
  }
}
