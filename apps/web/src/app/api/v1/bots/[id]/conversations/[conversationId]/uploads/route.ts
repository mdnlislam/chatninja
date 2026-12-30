/**
 * POST /api/v1/bots/:id/conversations/:conversationId/uploads — a person on the team asks to
 * upload one file for their reply. The inbox's half of /api/v1/chat/uploads.
 */
import { Types } from 'mongoose';
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { requireConversation } from '@/lib/bots/conversationAccess';
import { createUpload, uploadRequestShape } from '@/lib/chat/attachments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const paramsSchema = z.object({ id: z.string(), conversationId: z.string() });
const bodySchema = z.object(uploadRequestShape);

export const POST = withApi(
  { permission: 'conversation:reply', paramsSchema, bodySchema },
  async (ctx) => {
    const { bot } = await requireConversation(ctx.params);
    const ticket = await createUpload({
      botId: bot._id,
      uploader: { uploadedBy: new Types.ObjectId(ctx.session.userId) },
      name: ctx.body.name,
      size: ctx.body.size,
    });
    return json(ticket, { status: 201 });
  },
);
