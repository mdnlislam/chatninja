/**
 * POST /api/v1/chat — a visitor sends a message.
 *
 * Public: tenant scope is the *bot's* account, because a visitor is not a member of it.
 * `withPublicBot` owns that move and the origin allow-list that guards it. The team's reply
 * reaches the visitor through /api/v1/chat/events.
 */
import { assertTurnstileAllowed, checkChatRateLimit, verifyTurnstile } from '@chatninja/core';
import { z } from 'zod';

import { corsPreflight, withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { withPublicBot } from '@/lib/bots/publicBot';
import { attachmentIdsSchema } from '@/lib/chat/attachments';
import { receiveVisitorMessage } from '@/lib/chat/receive';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z
  .object({
    botId: z.string().min(1),
    sid: z.string().min(1).max(128),
    message: z.string().trim().max(4000).default(''),
    attachmentIds: attachmentIdsSchema,
    clientMsgId: z.string().min(1).max(128).optional(),
    pageUrl: z.url().optional(),
    turnstileToken: z.string().optional(),
    channel: z.enum(['widget', 'hosted', 'api']).optional(),
  })
  .refine((body) => body.message !== '' || body.attachmentIds.length > 0, {
    path: ['message'],
    message: 'Write a message or attach a file',
  });

export const OPTIONS = corsPreflight();

export const POST = withApi({ public: true, cors: true, bodySchema }, async (ctx) =>
  withPublicBot(
    {
      botId: ctx.body.botId,
      request: ctx.request,
      requestId: ctx.requestId,
      reason: 'chat: resolve bot',
    },
    async ({ bot, accountId }) => {
      const limit = await checkChatRateLimit({
        botId: ctx.body.botId,
        accountId,
        sid: ctx.body.sid,
        visitorLimit: bot.rateLimit?.perVisitorPer10m,
      });
      if (limit.requiresTurnstile) {
        const token = ctx.body.turnstileToken ?? '';
        if (token === '') assertTurnstileAllowed(false);
        const ok = await verifyTurnstile(token, ctx.ipHash);
        if (!ok) assertTurnstileAllowed(false);
      }

      const stored = await receiveVisitorMessage({
        botId: ctx.body.botId,
        sid: ctx.body.sid,
        message: ctx.body.message,
        attachmentIds: ctx.body.attachmentIds,
        clientMsgId: ctx.body.clientMsgId ?? null,
        pageUrl: ctx.body.pageUrl ?? null,
        channel: ctx.body.channel ?? (ctx.session ? 'api' : 'widget'),
      });
      return json(stored, { headers: { 'cache-control': 'no-store' } });
    },
  ),
);
