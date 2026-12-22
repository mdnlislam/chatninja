/**
 * Shared HTTP plumbing for the adapters: timeouts, one retry on a retryable failure, and
 * SSE parsing.
 *
 * Every provider streams with server-sent events but frames them slightly differently, so
 * the framing is parsed once here and each adapter only interprets its own JSON payloads.
 */
import { assertPublicUrl, SsrfBlockedError } from '@chatninja/shared';

import { mapHttpError, ProviderError, timeoutError } from './errors';

/** docs/06 § Failure handling. */
export const DEFAULT_TIMEOUT_MS = 30_000;
const RETRY_DELAY_MS = 2_000;

/**
 * A provider `baseUrl` is customer-supplied (openai_compatible), so it is checked before
 * every call: the response and the error detail both travel back to the owner, which makes
 * an unchecked URL a read-through to our private network (docs/16 § SSRF).
 */
async function guardUrl(provider: string, url: string): Promise<void> {
  try {
    await assertPublicUrl(url);
  } catch (error) {
    if (error instanceof SsrfBlockedError) {
      throw new ProviderError({
        code: 'bad_request',
        provider,
        message: 'That provider URL points at a private network and cannot be used',
        retryable: false,
      });
    }
    throw error;
  }
}

export interface RequestOptions {
  provider: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Combines the caller's abort signal with our own timeout. A caller aborting (an agent
 * interrupting an AI reply, docs/12) must be distinguishable from a provider timing out,
 * so the two are not conflated in the error.
 */
function withTimeout(signal: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  let timedOut = false;
  timer.unref?.();

  const onTimeout = () => {
    timedOut = true;
  };
  setTimeout(onTimeout, timeoutMs).unref?.();

  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }

  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer),
    didTimeOut: () => timedOut,
  };
}

async function once(options: RequestOptions): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const guard = withTimeout(options.signal, timeoutMs);

  try {
    await guardUrl(options.provider, options.url);
    const response = await fetch(options.url, {
      redirect: 'error',
      method: 'POST',
      headers: { 'content-type': 'application/json', ...options.headers },
      body: JSON.stringify(options.body),
      signal: guard.signal,
    });

    if (!response.ok) {
      throw mapHttpError(options.provider, response.status, await response.text());
    }
    return response;
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    // A caller-initiated abort is not a provider failure and must propagate untouched.
    if (options.signal?.aborted) throw error;
    if (guard.didTimeOut() || (error as Error).name === 'AbortError') {
      throw timeoutError(options.provider, timeoutMs);
    }
    throw new ProviderError({
      code: 'provider_unavailable',
      provider: options.provider,
      message: `Could not reach ${options.provider}`,
      detail: (error as Error).message,
      retryable: true,
    });
  } finally {
    guard.cleanup();
  }
}

/** One retry after 2 s for a retryable failure, exactly as docs/06 specifies. */
export async function postJson(options: RequestOptions): Promise<Response> {
  try {
    return await once(options);
  } catch (error) {
    if (!(error instanceof ProviderError) || !error.retryable) throw error;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    return once(options);
  }
}

export async function getJson<T>(options: Omit<RequestOptions, 'body'>): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const guard = withTimeout(options.signal, timeoutMs);
  try {
    await guardUrl(options.provider, options.url);
    const response = await fetch(options.url, {
      redirect: 'error',
      headers: options.headers,
      signal: guard.signal,
    });
    if (!response.ok) throw mapHttpError(options.provider, response.status, await response.text());
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    if (guard.didTimeOut()) throw timeoutError(options.provider, timeoutMs);
    throw new ProviderError({
      code: 'provider_unavailable',
      provider: options.provider,
      message: `Could not reach ${options.provider}`,
      detail: (error as Error).message,
      retryable: true,
    });
  } finally {
    guard.cleanup();
  }
}

export interface SseEvent {
  event?: string;
  data: string;
}

/**
 * Parses an SSE body into events.
 *
 * Buffers across chunk boundaries — a network chunk splits wherever TCP decides, routinely
 * mid-JSON, and a parser that assumed one chunk was one event would drop tokens under load
 * and look like a flaky provider.
 */
export async function* parseSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let separator = buffer.indexOf('\n\n');
      while (separator !== -1) {
        const raw = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);

        let event: string | undefined;
        const dataLines: string[] = [];
        for (const line of raw.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length > 0) {
          yield { ...(event === undefined ? {} : { event }), data: dataLines.join('\n') };
        }

        separator = buffer.indexOf('\n\n');
      }
    }
  } finally {
    reader.releaseLock();
  }
}
