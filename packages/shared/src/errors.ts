/**
 * Error taxonomy shared by every workspace. The API layer serializes these as
 * RFC 7807 problem documents (docs/00-README.md § Conventions).
 */
export type ErrorCode =
  | 'validation_failed'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'trial_exhausted'
  | 'key_invalid'
  | 'feature_not_available'
  | 'tenancy_violation'
  | 'internal';

export interface ProblemDocument {
  type: string;
  title: string;
  status: number;
  code: ErrorCode;
  detail?: string;
  instance?: string;
  errors?: unknown;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly detail?: string;
  readonly meta?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    status: number,
    message: string,
    options: { detail?: string; meta?: Record<string, unknown>; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    if (options.detail !== undefined) this.detail = options.detail;
    if (options.meta !== undefined) this.meta = options.meta;
  }

  toProblem(instance?: string): ProblemDocument {
    return {
      type: `https://chatninja.ai/problems/${this.code}`,
      title: this.message,
      status: this.status,
      code: this.code,
      ...(this.detail === undefined ? {} : { detail: this.detail }),
      ...(instance === undefined ? {} : { instance }),
    };
  }
}

export class ValidationError extends AppError {
  readonly issues: unknown;
  constructor(message = 'Request validation failed', issues?: unknown) {
    super('validation_failed', 400, message);
    this.issues = issues;
  }
  override toProblem(instance?: string): ProblemDocument {
    return { ...super.toProblem(instance), errors: this.issues };
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super('unauthorized', 401, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to do that') {
    super('forbidden', 403, message);
  }
}

/**
 * Used for cross-tenant access too. docs/16 § Abuse controls requires that ids
 * are not confirmed to a caller who does not own them, so the API answers 404
 * rather than 403 for a resource in another account.
 */
export class NotFoundError extends AppError {
  constructor(message = 'Not found') {
    super('not_found', 404, message);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Conflict') {
    super('conflict', 409, message);
  }
}

export class RateLimitedError extends AppError {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number, message = 'Too many requests') {
    super('rate_limited', 429, message);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class FeatureNotAvailableError extends AppError {
  constructor(feature: string) {
    super('feature_not_available', 403, `Your plan does not include ${feature}`, {
      meta: { feature },
    });
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}
