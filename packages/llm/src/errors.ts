/**
 * Provider error mapping.
 *
 * docs/06-retrieval-generation.md § Failure handling fixes the behaviour:
 *   401 → `key_invalid`, and the key is marked invalid
 *   429 → retry once after 2 s, then `rate_limited`
 *   timeout at 30 s
 *
 * Every provider reports these differently, so the mapping happens once, here, and the rest
 * of the system sees one shape. The upstream body is captured for the owner-only detail
 * docs/07 G3 requires — and run through the shared redactor first, because a provider
 * echoing the offending key back in its error message is exactly the S1 nightmare.
 */
import { redactString } from '@chatninja/shared';

export type ProviderErrorCode =
  | 'key_invalid'
  | 'rate_limited'
  | 'timeout'
  | 'context_length'
  | 'content_filter'
  | 'model_not_found'
  | 'provider_unavailable'
  | 'bad_request';

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly status: number | undefined;
  readonly provider: string;
  /** Safe to show an owner, never a visitor (docs/07 G3). Redacted. */
  readonly detail: string | undefined;
  readonly retryable: boolean;

  constructor(options: {
    code: ProviderErrorCode;
    provider: string;
    message: string;
    status?: number;
    detail?: string;
    retryable?: boolean;
  }) {
    super(options.message);
    this.name = 'ProviderError';
    this.code = options.code;
    this.provider = options.provider;
    this.status = options.status;
    this.detail =
      options.detail === undefined ? undefined : redactString(options.detail).slice(0, 500);
    this.retryable = options.retryable ?? false;
  }

  /** What a visitor is allowed to see (docs/07 G3). */
  get visitorMessage(): string {
    return this.code === 'rate_limited'
      ? 'This assistant is busy right now. Please try again in a moment.'
      : 'This assistant is temporarily unavailable.';
  }
}

/** Maps an HTTP status plus body to the documented code. */
export function mapHttpError(provider: string, status: number, body: string): ProviderError {
  const lower = body.toLowerCase();

  if (status === 401 || status === 403) {
    return new ProviderError({
      code: 'key_invalid',
      provider,
      status,
      message: `${provider} rejected the API key`,
      detail: body,
    });
  }
  if (status === 429) {
    return new ProviderError({
      code: 'rate_limited',
      provider,
      status,
      message: `${provider} rate limit reached`,
      detail: body,
      retryable: true,
    });
  }
  if (status === 404 || lower.includes('model_not_found') || lower.includes('does not exist')) {
    return new ProviderError({
      code: 'model_not_found',
      provider,
      status,
      message: `${provider} does not recognise that model`,
      detail: body,
    });
  }
  if (
    lower.includes('context length') ||
    lower.includes('too many tokens') ||
    lower.includes('maximum context')
  ) {
    return new ProviderError({
      code: 'context_length',
      provider,
      status,
      message: 'The conversation is too long for this model',
      detail: body,
    });
  }
  if (lower.includes('content_filter') || lower.includes('safety') || lower.includes('blocked')) {
    return new ProviderError({
      code: 'content_filter',
      provider,
      status,
      message: `${provider} blocked the request on safety grounds`,
      detail: body,
    });
  }
  if (status >= 500) {
    return new ProviderError({
      code: 'provider_unavailable',
      provider,
      status,
      message: `${provider} is unavailable`,
      detail: body,
      retryable: true,
    });
  }
  return new ProviderError({
    code: 'bad_request',
    provider,
    status,
    message: `${provider} rejected the request`,
    detail: body,
  });
}

export function timeoutError(provider: string, timeoutMs: number): ProviderError {
  return new ProviderError({
    code: 'timeout',
    provider,
    message: `${provider} did not respond within ${timeoutMs}ms`,
    retryable: true,
  });
}

export function isProviderError(value: unknown): value is ProviderError {
  return value instanceof ProviderError;
}
