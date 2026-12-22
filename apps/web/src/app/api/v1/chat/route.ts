/**
 * POST /api/v1/chat — docs/06-retrieval-generation.md.
 *
 * Public (widget) or session (playground). Tenant scope is the *bot's* account, not the
 * caller's session, because a visitor is not a member of the account — `withPublicBot`
 * owns that move and the origin allow-list that guards it.
 *
 * The response is an SSE stream. Two things about it are not obvious:
 *
 *   - `bindToTenant` re-enters the tenant scope for every `next()` the stream pulls. A
 *     ReadableStream's `pull` runs after the handler has returned, so without it the first
 *     poll would throw TenancyContextMissingError (see the sources progress route, which
 *     has the same shape and the long version of this note).
 *   - a heartbeat comment goes out every 15 s (docs/06 § Streaming contract). A proxy that
 *     sees no bytes for a minute closes the connection, and a long answer on a slow
 *     provider can be silent for exactly that long.
 */
import { assertTurnstileAllowed, checkChatRateLimit, verifyTurnstile } from '@chatninja/core';
import { bindToTenant } from '@chatninja/db';
import { logger } from '@chatninja/shared';
import { z } from 'zod';

import { corsPreflight, withApi } from '@/lib/api/handler';
import { withPublicBot } from '@/lib/bots/publicBot';
import { isBotMember } from '@/lib/chat/access';
import { runChatTurn } from '@/lib/chat/run';
import { heartbeat, sseFrame, SSE_HEADERS } from '@/lib/chat/sse';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  botId: z.string().min(1),
  sid: z.string().min(1).max(128),
  message: z.string().trim().min(1).max(4000),
  clientMsgId: z.string().min(1).max(128).optional(),
  pageUrl: z.url().optional(),
  turnstileToken: z.string().optional(),
  strictness: z.enum(['strict', 'balanced', 'permissive']).optional(),
  channel: z.enum(['widget', 'hosted', 'api']).optional(),
  /**
   * Ask for the retrieval trace (docs/09 § Playground, "why this answer"). Accepted from
   * anyone, honoured only for a caller holding a dashboard session — see below.
   */
  debug: z.boolean().optional(),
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

      const isMember = isBotMember(ctx.session, accountId);

      const frames = bindToTenant(
        () =>
          (async function* () {
            /*
             * The last line of defence for the stream.
             *
             * By the time a frame is pulled, the 200 and the SSE headers have already gone
             * out, so an exception here cannot become an HTTP error — it just severs the
             * connection, and the widget sits waiting on a stream that will never produce
             * anything. Every expected failure is already an `error` event; this turns an
             * UNEXPECTED one into the same shape, so the visitor is always told something
             * and the widget can always stop spinning.
             */
            try {
              yield* turn();
            } catch (error) {
              logger().error({ err: error, botId: ctx.body.botId }, 'chat turn failed');
              yield sseFrame('error', {
                event: 'error',
                code: 'internal',
                message: 'Something went wrong. Please try again.',
              });
            }
          })(),
        `chat/${ctx.body.botId}`,
      );

      async function* turn(): AsyncGenerator<string> {
        for await (const event of runChatTurn({
          botId: ctx.body.botId,
          sid: ctx.body.sid,
          message: ctx.body.message,
          clientMsgId: ctx.body.clientMsgId ?? null,
          pageUrl: ctx.body.pageUrl ?? null,
          // A visitor cannot loosen the bot's strictness (rule 4); only its own team can,
          // which is what the playground does.
          strictness: isMember ? (ctx.body.strictness ?? null) : null,
          channel: ctx.body.channel ?? (ctx.session ? 'api' : 'widget'),
          /*
           * A widget visitor must never receive the retrieval trace: it contains
           * knowledge-base text that was retrieved and NOT cited, which is content the
           * bot deliberately did not say. The session check is the gate, and it is here
           * rather than in the turn because this is where a session exists.
           */
          debug: ctx.body.debug === true && isMember,
        })) {
          yield sseFrame(event.event, event);
        }
      }

      const iterator = heartbeat(frames, ctx.request.signal)[Symbol.asyncIterator]();
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const next = await iterator.next();
          if (next.done === true) {
            controller.close();
            return;
          }
          controller.enqueue(encoder.encode(next.value));
        },
        async cancel() {
          await iterator.return?.(undefined);
        },
      });

      return new Response(stream, { headers: SSE_HEADERS });
    },
  ),
);
