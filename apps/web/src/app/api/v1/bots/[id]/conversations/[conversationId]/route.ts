/**
 * GET · PATCH /api/v1/bots/:id/conversations/:conversationId
 *
 * GET is the inbox thread. `?since=<seq>` returns only newer messages, which is how an open
 * thread stays live. PATCH closes or reopens the conversation and marks it read.
 */
import { audit } from '@chatninja/core';
import { Conversation, Lead, Message } from '@chatninja/db';
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json, noContent } from '@/lib/api/problem';
import { requireConversation } from '@/lib/bots/conversationAccess';
import { needsHuman } from '@/lib/chat/messages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const paramsSchema = z.object({ id: z.string(), conversationId: z.string() });
const querySchema = z.object({ since: z.coerce.number().int().min(0).default(0) });
const patchSchema = z.object({
  state: z.enum(['open', 'closed']).optional(),
  read: z.literal(true).optional(),
});

export const GET = withApi(
  { permission: 'conversation:read', paramsSchema, querySchema },
  async (ctx) => {
    const { bot, conversation } = await requireConversation(ctx.params);

    const [messages, lead] = await Promise.all([
      Message.find({ conversationId: conversation._id, seq: { $gt: ctx.query.since } })
        .sort({ seq: 1 })
        .limit(500)
        .lean(),
      Lead.findOne({ conversationId: conversation._id }).sort({ createdAt: -1 }).lean(),
    ]);
    const contact = new Map<string, string>(
      lead ? (lead.fields instanceof Map ? lead.fields : Object.entries(lead.fields)) : [],
    );

    return json({
      conversation: {
        id: conversation._id.toHexString(),
        channel: conversation.channel,
        state: conversation.state,
        human: needsHuman(bot, conversation.state),
        unread: conversation.unreadForAgents ?? 0,
        contact: { name: contact.get('name') ?? null, email: contact.get('email') ?? null },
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
  },
);

export const PATCH = withApi(
  { permission: 'conversation:reply', paramsSchema, bodySchema: patchSchema },
  async (ctx) => {
    const { conversation } = await requireConversation(ctx.params);
    const { state, read } = ctx.body;

    const changes = {
      ...(read ? { unreadForAgents: 0 } : {}),
      ...(state === undefined ? {} : { state }),
      // Closing means "nothing left to answer", so it also cancels the pending email.
      ...(state === 'closed' ? { unreadForAgents: 0, pendingAlertSeq: null } : {}),
    };
    if (Object.keys(changes).length > 0) {
      await Conversation.updateOne({ _id: conversation._id }, { $set: changes });
    }

    if (state !== undefined && state !== conversation.state) {
      await audit({
        entity: 'conversation',
        entityId: conversation._id.toHexString(),
        action: state === 'closed' ? 'conversation.closed' : 'conversation.reopened',
        before: { state: conversation.state },
        after: { state },
      });
    }
    return noContent();
  },
);
