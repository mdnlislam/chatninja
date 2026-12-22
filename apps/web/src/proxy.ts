/**
 * Request proxy (Next 16 name for what Next 15 called middleware).
 *
 * Next 16 runs this on the Node runtime only. It still does
 * cookie-SHAPE checks only and never resolves a session, so it stays cheap on every request. An ESLint rule and a test assert
 * that @chatninja/db is unreachable from this file; real authentication happens in withApi,
 * on the Node runtime, where the tenant context exists.
 */
import { NextResponse, type NextRequest } from 'next/server';

const SESSION_COOKIE = '_cn_sess';

/** Dashboard areas that are pointless to render signed-out. */
const PROTECTED_PREFIXES = ['/app'];

export function proxy(request: NextRequest): NextResponse {
  const requestId = request.headers.get('x-request-id') ?? crypto.randomUUID();
  const hasSessionCookie = request.cookies.has(SESSION_COOKIE);

  if (
    PROTECTED_PREFIXES.some((prefix) => request.nextUrl.pathname.startsWith(prefix)) &&
    !hasSessionCookie
  ) {
    const login = new URL('/login', request.url);
    login.searchParams.set('next', request.nextUrl.pathname);
    return NextResponse.redirect(login);
  }

  const response = NextResponse.next();
  response.headers.set('x-request-id', requestId);
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
