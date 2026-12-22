/**
 * Browser-side API client.
 *
 * Exists so no component hand-rolls the CSRF header: every state-changing call goes through
 * here, reads the readable `_cn_csrf` cookie, and echoes it. A call site that forgets would
 * get a 403 from withApi, which is the correct failure but a poor developer experience.
 */
const CSRF_COOKIE = '_cn_csrf';

function csrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.split('; ').find((part) => part.startsWith(`${CSRF_COOKIE}=`));
  return match ? decodeURIComponent(match.slice(CSRF_COOKIE.length + 1)) : '';
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  headers.set('accept', 'application/json');
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers.set('x-cn-csrf', csrfToken());

  const response = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  const text = await response.text();
  const payload: unknown = text ? JSON.parse(text) : null;

  if (!response.ok) {
    throw new ApiError(response.status, payload);
  }
  return payload as T;
}

interface ProblemBody {
  title?: string;
  detail?: string;
  code?: string;
  errors?: { path?: (string | number)[]; message?: string }[];
}

/**
 * An RFC 7807 problem, as an Error the UI can render.
 *
 * `detail` and the Zod issue list are carried through, not dropped: "Invalid request body"
 * alone tells someone editing a 20-field behaviour form nothing at all, and the field-level
 * messages are the whole point of validating field by field.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly issues: { field: string; message: string }[];

  constructor(status: number, payload: unknown) {
    const problem = (payload ?? {}) as ProblemBody;
    const issues = (problem.errors ?? []).map((issue) => ({
      field: (issue.path ?? []).join('.'),
      message: issue.message ?? 'is invalid',
    }));
    const detail =
      problem.detail ??
      (issues.length > 0
        ? issues.map((issue) => `${issue.field || 'value'} ${issue.message}`).join('; ')
        : undefined);

    super([problem.title, detail].filter(Boolean).join(' — ') || `Request failed with ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = problem.code ?? String(status);
    this.issues = issues;
  }
}
