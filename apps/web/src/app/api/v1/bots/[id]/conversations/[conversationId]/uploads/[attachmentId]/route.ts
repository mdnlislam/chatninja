/**
 * GET · POST /api/v1/bots/:id/conversations/:conversationId/uploads/:attachmentId
 *
 * GET opens a file that was sent in this conversation, by redirecting to a short-lived storage
 * link; `?download=1` saves it instead. The address itself never expires and works only for a
 * signed-in member of the account. POST finishes an upload the caller started.
 */
import { Message } from '@chatninja/db';
import { NotFoundError } from '@chatninja/shared';
import { Types } from 'mongoose';
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { requireConversation } from '@/lib/bots/conversationAccess';
import { attachmentLink, completeUpload } from '@/lib/chat/attachments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  attachmentId: z.string(),
});
const querySchema = z.object({ download: z.literal('1').optional() });

export const GET = withApi(
  { permission: 'conversation:read', paramsSchema, querySchema },
  async (ctx) => {
    const { conversation } = await requireConversation(ctx.params);
    if (!Types.ObjectId.isValid(ctx.params.attachmentId)) throw new NotFoundError();
    const id = new Types.ObjectId(ctx.params.attachmentId);
    const message = await Message.findOne({
      conversationId: conversation._id,
      'attachments._id': id,
    })
      .select('attachments')
      .lean();
    const file = message?.attachments.find((entry) => entry._id.equals(id));
    if (!file) throw new NotFoundError();
    return new Response(null, {
      status: 302,
      headers: {
        location: attachmentLink(file, { download: ctx.query.download === '1' }),
        'cache-control': 'private, no-store',
      },
    });
  },
);

export const POST = withApi({ permission: 'conversation:reply', paramsSchema }, async (ctx) => {
  const { bot } = await requireConversation(ctx.params);
  const attachment = await completeUpload({
    botId: bot._id,
    uploader: { uploadedBy: new Types.ObjectId(ctx.session.userId) },
    attachmentId: ctx.params.attachmentId,
  });
  return json({ attachment });
});
