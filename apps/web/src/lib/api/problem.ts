/**
 * RFC 7807 responses. docs/00-README.md § Conventions: "REST under /api/v1, JSON, cursor
 * pagination, RFC 7807 errors".
 *
 * An unexpected error is deliberately flattened to a generic 500 body: the message could
 * carry a filter fragment, a provider response, or a stack path, and this is the last place
 * before a payload leaves the process (S1).
 */
import { isAppError, logger, type ProblemDocument } from '@chatninja/shared';

export function problemResponse(error: unknown, instance?: string): Response {
  if (isAppError(error)) {
    const body = error.toProblem(instance);
    const headers: Record<string, string> = { 'content-type': 'application/problem+json' };
    if (error.code === 'rate_limited') {
      headers['retry-after'] = String(
        (error as { retryAfterSeconds?: number }).retryAfterSeconds ?? 60,
      );
    }
    return new Response(JSON.stringify(body), { status: error.status, headers });
  }

  logger().error({ err: error, instance }, 'unhandled error in route handler');

  const body: ProblemDocument = {
    type: 'https://chatninja.ai/problems/internal',
    title: 'Something went wrong',
    status: 500,
    code: 'internal',
    ...(instance === undefined ? {} : { instance }),
  };
  return new Response(JSON.stringify(body), {
    status: 500,
    headers: { 'content-type': 'application/problem+json' },
  });
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...init.headers },
  });
}

export function noContent(): Response {
  return new Response(null, { status: 204 });
}
