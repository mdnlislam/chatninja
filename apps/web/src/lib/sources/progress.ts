/**
 * The event stream behind GET /api/v1/bots/:id/sources/:sourceId/progress.
 *
 * docs/05-ingestion.md § Website crawler: "Per-page status persisted; source progress
 * streamed to the UI (SSE endpoint)". The Sources tab uses it for the live progress bar
 * docs/09 § Bots asks for.
 *
 * Polling, not a change stream. The source row is updated a handful of times per crawl, a
 * one-second `findOne` on a single indexed document is cheaper than holding a change-stream
 * cursor per open tab, and it degrades into "the bar updates a second late" rather than
 * into a dropped connection when Mongo fails over.
 *
 * Everything here is pure — the caller injects the read, the clock and the sleep — so the
 * 15-second heartbeat and the close-on-terminal rule are unit-testable with no database,
 * no network and no real time passing.
 */

/** The statuses at which ingestion has finished and the stream has nothing left to say. */
export const TERMINAL_STATUSES = ['ready', 'error'] as const;

export const SSE_HEADERS: Record<string, string> = {
  'content-type': 'text/event-stream; charset=utf-8',
  // An SSE body that gets cached or buffered is an SSE body that never arrives: Cloudflare
  // and Traefik both need telling, hence no-transform and the nginx-style hint.
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no',
};

/** A comment frame: every SSE client ignores it, every idle-timeout proxy sees traffic. */
export const SSE_HEARTBEAT = ': heartbeat\n\n';

export const DEFAULT_POLL_MS = 1_000;
export const DEFAULT_HEARTBEAT_MS = 15_000;
/** A tab left open overnight must not hold a Mongo poll forever; EventSource reconnects. */
export const DEFAULT_MAX_DURATION_MS = 10 * 60_000;

export interface ProgressSnapshot {
  status: string;
  pages: number;
  pagesTotal: number;
  characters: number;
  chunks: number;
  error: string | null;
  updatedAt: string | null;
}

export interface ProgressStreamOptions {
  /** Resolves null once the source is gone — deleted mid-stream is a normal ending. */
  read: () => Promise<ProgressSnapshot | null>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  signal?: AbortSignal;
  pollMs?: number;
  heartbeatMs?: number;
  maxDurationMs?: number;
}

export function sseFrame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function isTerminalStatus(status: string): boolean {
  return (TERMINAL_STATUSES as readonly string[]).includes(status);
}

/**
 * Yields encoded SSE frames until the source reaches a terminal status, vanishes, the
 * client disconnects, or the stream ages out.
 *
 * Only *changes* are sent. A crawl of a thousand pages would otherwise emit an identical
 * frame every second for its whole run, and the heartbeat exists precisely so that silence
 * is safe.
 */
export async function* progressStream(options: ProgressStreamOptions): AsyncGenerator<string> {
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const maxDurationMs = options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;

  const startedAt = options.now();
  let lastPayload: string | undefined;
  let lastFrameAt = startedAt;

  while (options.signal?.aborted !== true) {
    const snapshot = await options.read();

    if (!snapshot) {
      // Deleted while the tab watched it. Say so rather than stalling until the timeout.
      yield sseFrame('done', { status: 'deleted' });
      return;
    }

    const payload = JSON.stringify(snapshot);
    const terminal = isTerminalStatus(snapshot.status);

    if (payload !== lastPayload) {
      lastPayload = payload;
      lastFrameAt = options.now();
      yield sseFrame(terminal ? 'done' : 'progress', snapshot);
    } else if (options.now() - lastFrameAt >= heartbeatMs) {
      lastFrameAt = options.now();
      yield SSE_HEARTBEAT;
    }

    if (terminal) return;

    if (options.now() - startedAt >= maxDurationMs) {
      yield sseFrame('timeout', snapshot);
      return;
    }

    await options.sleep(pollMs);
  }
}
