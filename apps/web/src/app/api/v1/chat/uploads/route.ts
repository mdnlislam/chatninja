/**
 * POST /api/v1/chat/uploads — a visitor asks to upload one file. The answer says where the
 * browser may send the bytes; they do not pass through this server.
 */
import { z } from 'zod';

import { corsPreflight, withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { withPublicBot } from '@/lib/bots/publicBot';
import { createUpload, uploadRequestShape } from '@/lib/chat/attachments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  botId: z.string().min(1).max(64),
  sid: z.string().min(1).max(128),
  ...uploadRequestShape,
});

export const OPTIONS = corsPreflight();

export const POST = withApi({ public: true, cors: true, bodySchema }, async (ctx) =>
  withPublicBot(
    {
      botId: ctx.body.botId,
      request: ctx.request,
      requestId: ctx.requestId,
      reason: 'widget: start upload',
    },
    async ({ bot }) =>
      json(
        await createUpload({
          botId: bot._id,
          uploader: { visitorSid: ctx.body.sid },
          name: ctx.body.name,
          size: ctx.body.size,
        }),
        { status: 201, headers: { 'cache-control': 'no-store' } },
      ),
  ),
);
