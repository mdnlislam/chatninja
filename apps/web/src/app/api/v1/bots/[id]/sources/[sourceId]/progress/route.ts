/**
 * GET /api/v1/bots/:id/sources/:sourceId/progress — the SSE endpoint docs/05 § Website
 * crawler specifies ("source progress streamed to the UI"), feeding the live progress the
 * Sources tab shows while a crawl runs (docs/09 § Bots).
 *
 * ── The tenant-context hazard ──────────────────────────────────────────────────────────
 * withApi() opens the tenant scope, calls this handler, and closes the scope the moment the
 * handler returns. A ReadableStream's `pull` runs *after* that: by the time the first poll
 * fires, the AsyncLocalStorage store is gone, and packages/db/src/context.ts is explicit
 * that this is the case a lazily-resolved query cannot cover — "the remaining escape hatch
 * is work whose continuation the platform schedules later … those must capture the
 * accountId and re-enter runWithTenant themselves."
 *
 * `bindToTenant` is that re-entry. It captures the context synchronously, here, while the
 * scope is still live, and re-enters it for every `next()` the stream pulls. Without it the
 * tenancy plugin would throw TenancyContextMissingError on the first poll — loudly, by
 * design, rather than reading another tenant's row.
 */
import { bindToTenant } from '@chatninja/db';
import { NotFoundError } from '@chatninja/shared';

import { withApi } from '@/lib/api/handler';
import { progressStream, SSE_HEADERS } from '@/lib/sources/progress';
import { findSource, readProgressSnapshot, requireBotId } from '@/lib/sources/queries';
import { sourceParamsSchema } from '@/lib/sources/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Resolves early when the client disconnects, so a closed tab is not held for a poll. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
    function finish(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
  });
}

export const GET = withApi(
  { permission: 'bot:read', paramsSchema: sourceParamsSchema },
  async (ctx) => {
    const botId = await requireBotId(ctx.params.id);

    // Resolved inside the scope, before any streaming starts: an unknown or another
    // account's source must answer a 404 problem document, not an empty event stream.
    const source = await findSource(botId, ctx.params.sourceId);
    if (!source) throw new NotFoundError();

    const sourceId = source._id;
    const { signal } = ctx.request;

    const frames = bindToTenant(
      () =>
        progressStream({
          read: () => readProgressSnapshot(botId, sourceId),
          sleep: (ms) => sleep(ms, signal),
          now: () => Date.now(),
          signal,
        }),
      `sources/${sourceId.toHexString()}/progress`,
    );

    const iterator = frames[Symbol.asyncIterator]();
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
        // Ends the generator, which closes the poll loop; without this a navigated-away tab
        // would keep querying until the stream's own timeout.
        await iterator.return?.();
      },
    });

    return new Response(stream, { headers: SSE_HEADERS });
  },
);
