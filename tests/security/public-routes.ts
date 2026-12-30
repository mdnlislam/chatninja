/**
 * Routes that must work signed-out, each with its own control instead of a session.
 *
 * This list is short on purpose: the S2 suite asserts that EVERY other route answers 401
 * without a cookie, so adding an entry here is a deliberate security decision that shows up
 * in review rather than a silent consequence of forgetting `withApi({})`.
 */
export const PUBLIC_ROUTES: { pathname: string; why: string }[] = [
  {
    pathname: '/api/healthz',
    why: 'liveness probe; the deploy gate polls it before any session exists',
  },
  { pathname: '/api/readyz', why: 'readiness probe for the load balancer' },
  { pathname: '/api/metrics', why: 'scraped by Prometheus on the private network (docs/03)' },
  { pathname: '/api/v1/auth/signup', why: 'creates the first session' },
  { pathname: '/api/v1/auth/magic-link', why: 'issues a sign-in link; always answers 202' },
  { pathname: '/api/v1/auth/verify', why: 'exchanges a magic-link token for a session' },
  { pathname: '/api/v1/auth/password/login', why: 'exchanges credentials for a session' },
  {
    pathname: '/api/v1/chat',
    why: 'widget visitors have no dashboard session; origin allow-list is the control',
  },
  {
    pathname: '/api/v1/chat/config',
    why: 'the widget must paint before it can ask anything; same origin allow-list (W5)',
  },
  {
    pathname: '/api/v1/chat/events',
    why: 'the widget reads its own transcript; same origin allow-list, keyed by the secret sid',
  },
  {
    pathname: '/api/v1/chat/files',
    why: 'development stand-in for Cloudinary; needs a signature per file, off in production',
  },
  {
    pathname: '/api/v1/chat/uploads',
    why: 'a visitor starts an upload; same origin allow-list, plus a limit per visitor',
  },
  {
    pathname: '/api/v1/chat/uploads/complete',
    why: 'a visitor finishes their own upload; same origin allow-list, keyed by the secret sid',
  },
  {
    pathname: '/api/v1/chat/lead',
    why: 'the widget lead form and handoff card; same origin allow-list, plus rate limit',
  },
  {
    pathname: '/widget/v1/[file]',
    why: 'the widget bundles themselves; static files with no tenant data in them',
  },
];

export function isPublicRoute(pathname: string): boolean {
  return PUBLIC_ROUTES.some((route) => route.pathname === pathname);
}
