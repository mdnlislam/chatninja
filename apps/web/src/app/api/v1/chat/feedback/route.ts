/**
 * POST /api/v1/chat/feedback — the thumbs on an AI answer (docs/08 § Features).
 *
 * The visitor proves nothing beyond holding the message id and being on an allowed origin,
 * which is the same standing they had to send the message. Two properties keep that from
 * being a write primitive:
 *
 *   - the update runs inside the BOT's tenant scope, so a message id from another account
 *     simply is not found;
 *   - the filter pins `from: 'ai'` and the bot, so the only field a visitor can move is the
 *     feedback on an answer this bot gave them.
 */
import { Message } from '@chatninja/db';
import { MESSAGE_FEEDBACK } from '@chatninja/db/models';
import { NotFoundError } from '@chatninja/shared';
import { Types } from 'mongoose';
import { z } from 'zod';

import { corsPreflight, withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { withPublicBot } from '@/lib/bots/publicBot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  botId: z.string().min(1).max(64),
  messageId: z.string().min(1).max(64),
  /** `null` retracts a vote, which is what clicking the same thumb again does. */
  feedback: z.union([z.enum([...MESSAGE_FEEDBACK]), z.null()]),
});

export const OPTIONS = corsPreflight();

export const POST = withApi({ public: true, cors: true, bodySchema }, async (ctx) =>
  withPublicBot(
    { botId: ctx.body.botId, request: ctx.request, reason: 'widget: message feedback' },
    async ({ bot }) => {
      if (!Types.ObjectId.isValid(ctx.body.messageId)) throw new NotFoundError();

      const updated = await Message.findOneAndUpdate(
        { _id: new Types.ObjectId(ctx.body.messageId), botId: bot._id, from: 'ai' },
        { $set: { feedback: ctx.body.feedback } },
      ).setOptions({ returnDocument: 'after', lean: true });
      if (!updated) throw new NotFoundError();

      return json({ feedback: updated.feedback ?? null });
    },
  ),
);
