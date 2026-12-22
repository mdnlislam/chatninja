import { describe, expect, it } from 'vitest';

import { securityHeaders } from './headers';

function headerFor(source: string, key: string): string | undefined {
  return securityHeaders()
    .find((r) => r.source === source)
    ?.headers.find((h) => h.key === key)?.value;
}

describe('security headers', () => {
  it('forbids framing the dashboard and sign-in pages (clickjacking)', () => {
    for (const source of ['/app/:path*', '/login', '/auth/:path*']) {
      expect(headerFor(source, 'X-Frame-Options')).toBe('DENY');
      expect(headerFor(source, 'Content-Security-Policy')).toContain("frame-ancestors 'none'");
    }
  });

  it('does NOT forbid framing the hosted bot page or the widget assets', () => {
    const denied = securityHeaders().filter((r) =>
      r.headers.some((h) => h.key === 'X-Frame-Options'),
    );
    for (const rule of denied) {
      expect(rule.source.startsWith('/b')).toBe(false);
      expect(rule.source.startsWith('/widget')).toBe(false);
    }
  });

  it('sets nosniff and a referrer policy everywhere', () => {
    expect(headerFor('/:path*', 'X-Content-Type-Options')).toBe('nosniff');
    expect(headerFor('/:path*', 'Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });
});
