/**
 * POST /api/v1/bots/:id/conversations/:conversationId/messages — a person's reply.
 *
 * Replying marks the conversation as handled by the team, and the pending "nobody has replied" email is cancelled.
 */
import { audit } from '@chatninja/core';
import { Types } from 'mongoose';
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { requireConversation } from '@/lib/bots/conversationAccess';
import { attachmentIdsSchema } from '@/lib/chat/attachments';
import { appendAgentMessage } from '@/lib/chat/messages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const paramsSchema = z.object({ id: z.string(), conversationId: z.string() });
const bodySchema = z
  .object({
    content: z.string().trim().max(4000).default(''),
    attachmentIds: attachmentIdsSchema,
    /** Makes a retry after a dropped connection safe: the same id is stored once. */
    clientMsgId: z.string().min(1).max(128),
  })
  .refine((body) => body.content !== '' || body.attachmentIds.length > 0, {
    path: ['content'],
    message: 'Write a reply or attach a file',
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
      attachmentIds: ctx.body.attachmentIds,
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
