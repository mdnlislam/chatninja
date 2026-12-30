/**
 * POST /api/v1/chat/uploads/complete — the visitor's file has arrived in storage. The server
 * reads it and answers whether it may be sent.
 */
import { z } from 'zod';

import { corsPreflight, withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { withPublicBot } from '@/lib/bots/publicBot';
import { completeUpload } from '@/lib/chat/attachments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  botId: z.string().min(1).max(64),
  sid: z.string().min(1).max(128),
  attachmentId: z.string().min(1).max(64),
});

export const OPTIONS = corsPreflight();

export const POST = withApi({ public: true, cors: true, bodySchema }, async (ctx) =>
  withPublicBot(
    {
      botId: ctx.body.botId,
      request: ctx.request,
      requestId: ctx.requestId,
      reason: 'widget: finish upload',
    },
    async ({ bot }) =>
      json({
        attachment: await completeUpload({
          botId: bot._id,
          uploader: { visitorSid: ctx.body.sid },
          attachmentId: ctx.body.attachmentId,
        }),
      }),
  ),
);
