/**
 * CSRF for route handlers.
 *
 * Next 15 checks the Origin header for Server Actions but NOT for route handlers, so the
 * wrapper has to. Two independent checks are required on every state-changing verb:
 *
 *   1. a double-submit token that is *session-bound* — HMAC of the session id under that
 *      session's own secret — so it cannot be forged or replayed from another session;
 *   2. an Origin / Sec-Fetch-Site check.
 *
 * Either alone is weak: a plain double-submit falls to a subdomain that can set cookies,
 * and Origin alone falls to a request that omits it. SameSite=Lax cannot substitute for
 * either, because the session cookie must be Lax for magic links to work.
 *
 * docs/16-security-abuse-privacy.md § Secrets (sessions, CSRF).
 */
import { env, ForbiddenError } from '@chatninja/shared';

import { safeEqual } from '@/lib/auth/hash';
import { csrfTokenFor } from '@/lib/auth/session';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Paths exempt from CSRF, each with its own authentication instead:
 *   /api/v1/webhooks/*  — Stripe signature verification (E7)
 *   /api/v1/chat        — bot public key plus a per-bot origin allow-list (E4)
 * Nothing may be added here without an equivalent control.
 */
export const CSRF_EXEMPT_PREFIXES = ['/api/v1/webhooks/', '/api/v1/chat'];

export function isCsrfExempt(pathname: string): boolean {
  return CSRF_EXEMPT_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export function requiresCsrf(method: string, pathname: string): boolean {
  return !SAFE_METHODS.has(method.toUpperCase()) && !isCsrfExempt(pathname);
}

function originAllowed(request: Request): boolean {
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite === 'same-origin' || fetchSite === 'same-site') return true;
  // `none` means a direct navigation, which cannot carry a JSON body from another site.
  if (fetchSite === 'none') return true;

  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(env().APP_URL).origin;
  } catch {
    return false;
  }
}

export function assertCsrf(
  request: Request,
  session: { sessionId: string; csrfSecret: string } | undefined,
): void {
  /*
   * No session means there are no ambient credentials for a cross-site page to ride on, so
   * there is nothing to forge — CSRF is about a browser attaching a cookie the user did not
   * intend to send. Checking Origin here anyway would reject every non-browser client
   * (a CLI, a server-to-server call, a test runner's request context) from sign-up and
   * sign-in, which are public by design. Authentication is enforced separately.
   */
  if (!session) return;

  if (!originAllowed(request)) {
    throw new ForbiddenError('Request origin is not allowed');
  }
  const header = request.headers.get('x-cn-csrf');
  if (!header || !safeEqual(header, csrfTokenFor(session.sessionId, session.csrfSecret))) {
    throw new ForbiddenError('Missing or invalid CSRF token');
  }
}
