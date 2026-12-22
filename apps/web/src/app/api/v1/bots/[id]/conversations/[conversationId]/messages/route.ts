/**
 * POST /api/v1/bots/:id/conversations/:conversationId/messages — a person's reply.
 *
 * Replying takes the conversation over: the AI stops answering it until it is closed
 * (docs/12 § States), and the pending "nobody has replied" email is cancelled.
 */
import { audit } from '@chatninja/core';
import { Types } from 'mongoose';
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { requireConversation } from '@/lib/bots/conversationAccess';
import { appendAgentMessage } from '@/lib/chat/messages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const paramsSchema = z.object({ id: z.string(), conversationId: z.string() });
const bodySchema = z.object({
  content: z.string().trim().min(1).max(4000),
  /** Makes a retry after a dropped connection safe: the same id is stored once. */
  clientMsgId: z.string().min(1).max(128),
});

export const POST = withApi(
  { permission: 'conversation:reply', paramsSchema, bodySchema },
  async (ctx) => {
    const { bot, conversation } = await requireConversation(ctx.params);
    const message = await appendAgentMessage({
      conversationId: conversation._id,
      botId: bot._id,
      authorId: new Types.ObjectId(ctx.session.userId),
      content: ctx.body.content,
      clientMsgId: ctx.body.clientMsgId,
    });

    if (conversation.state !== 'handoff') {
      await audit({
        entity: 'conversation',
        entityId: conversation._id.toHexString(),
        action: 'conversation.taken_over',
        before: { state: conversation.state },
        after: { state: 'handoff' },
      });
    }

    return json({ message }, { status: 201 });
  },
);
