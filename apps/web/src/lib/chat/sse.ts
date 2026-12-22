/**
 * SSE framing for the chat stream. docs/06 § Streaming contract.
 */
export const SSE_HEADERS: Record<string, string> = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  // Traefik and Cloudflare both buffer by default, which turns a token stream into one
  // delivery at the end (docs/03 § Edge).
  'x-accel-buffering': 'no',
};

export function sseFrame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Interval between keep-alive comments, per docs/06 § Streaming contract. */
export const HEARTBEAT_MS = 15_000;

/**
 * Wraps a frame stream so a `: keep-alive` comment goes out whenever the source has been
 * silent for `HEARTBEAT_MS`. A comment line is a no-op to every SSE client, and is what
 * stops an idle proxy from closing a connection mid-answer.
 *
 * The race is between the next source frame and a timer, so a slow first token does not
 * delay the heartbeat and a heartbeat does not consume a frame. `pending` holds the
 * in-flight `next()` across iterations — awaiting it twice would drop frames.
 */
export async function* heartbeat(
  source: AsyncIterable<string>,
  signal?: AbortSignal,
  intervalMs: number = HEARTBEAT_MS,
): AsyncGenerator<string> {
  const iterator = source[Symbol.asyncIterator]();
  let pending: Promise<IteratorResult<string>> | null = null;

  try {
    for (;;) {
      pending ??= iterator.next();

      let timer: ReturnType<typeof setTimeout> | undefined;
      const tick = new Promise<'tick'>((resolve) => {
        timer = setTimeout(() => resolve('tick'), intervalMs);
      });

      const winner = await Promise.race([pending, tick]);
      clearTimeout(timer);

      if (winner === 'tick') {
        if (signal?.aborted === true) return;
        yield ': keep-alive\n\n';
        continue;
      }

      pending = null;
      if (winner.done === true) return;
      yield winner.value;
    }
  } finally {
    await iterator.return?.();
  }
}
