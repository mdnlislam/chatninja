/**
 * GET /api/v1/bots/:id/conversations/:conversationId — the transcript drawer of
 * docs/09 § Bots → Conversations: "detail drawer with transcript, citations".
 *
 * The bot is resolved first through the scoped model, and the conversation is then filtered
 * by that bot's id as well as its own — so a conversation id belonging to another bot IN
 * THE SAME ACCOUNT does not open under this bot either. The tenancy plugin would not catch
 * that one; it is not a cross-tenant read, just a wrong one.
 */
import { Conversation, Message } from '@chatninja/db';
import { NotFoundError } from '@chatninja/shared';
import { Types } from 'mongoose';
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { requireBot } from '@/lib/bots/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const paramsSchema = z.object({ id: z.string(), conversationId: z.string() });

export const GET = withApi({ permission: 'conversation:read', paramsSchema }, async (ctx) => {
  const bot = await requireBot(ctx.params.id);
  if (!Types.ObjectId.isValid(ctx.params.conversationId)) throw new NotFoundError();

  const conversation = await Conversation.findOne({
    _id: new Types.ObjectId(ctx.params.conversationId),
    botId: bot._id,
  }).lean();
  if (!conversation) throw new NotFoundError();

  const messages = await Message.find({ conversationId: conversation._id })
    .sort({ seq: 1 })
    .limit(500)
    .lean();

  return json({
    conversation: {
      id: conversation._id.toHexString(),
      channel: conversation.channel,
      state: conversation.state,
      visitorSid: conversation.visitorSid,
      pageUrl: conversation.pageUrl ?? null,
      locale: conversation.locale ?? null,
      createdAt: conversation.createdAt,
      lastMessageAt: conversation.lastMessageAt ?? null,
    },
    messages: messages.map((message) => ({
      id: message._id.toHexString(),
      seq: message.seq,
      from: message.from,
      content: message.content,
      citations: message.citations ?? [],
      feedback: message.feedback ?? null,
      model: message.model ?? null,
      cacheHit: message.cacheHit === true,
      latencyMs: message.latencyMs ?? null,
      createdAt: message.createdAt,
    })),
  });
});
