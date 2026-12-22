/** Serializes cookie attributes onto a Response. */
import type { CookieAttributes } from '@/lib/auth/session';

function serialize(cookie: CookieAttributes): string {
  const parts = [
    `${cookie.name}=${encodeURIComponent(cookie.value)}`,
    `Path=${cookie.path}`,
    `Max-Age=${cookie.maxAge}`,
    `SameSite=${cookie.sameSite === 'lax' ? 'Lax' : cookie.sameSite}`,
  ];
  if (cookie.httpOnly) parts.push('HttpOnly');
  if (cookie.secure) parts.push('Secure');
  if (cookie.domain) parts.push(`Domain=${cookie.domain}`);
  return parts.join('; ');
}

export function setCookies(response: Response, cookies: CookieAttributes[]): Response {
  for (const cookie of cookies) {
    response.headers.append('set-cookie', serialize(cookie));
  }
  return response;
}

/** Max-Age=0 expires the cookie with the same attributes it was set with. */
export function clearCookies(response: Response, names: string[], domain: string): Response {
  for (const name of names) {
    const parts = [`${name}=`, 'Path=/', 'Max-Age=0', 'SameSite=Lax'];
    if (domain) parts.push(`Domain=${domain}`);
    response.headers.append('set-cookie', parts.join('; '));
  }
  return response;
}
