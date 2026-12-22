/**
 * Response headers (docs/08 § Performance and safety, docs/16).
 *
 * The dashboard and sign-in pages must never be framed: a transparent iframe over a
 * "Delete bot" button is clickjacking. The hosted bot page (/b) and the widget assets
 * (/widget) are deliberately NOT listed as no-framing — embedding them is their purpose.
 */
export interface HeaderRule {
  source: string;
  headers: Array<{ key: string; value: string }>;
}

export function securityHeaders(): HeaderRule[] {
  const noFraming = [
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  ];
  return [
    {
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      ],
    },
    { source: '/app/:path*', headers: noFraming },
    { source: '/login', headers: noFraming },
    { source: '/auth/:path*', headers: noFraming },
  ];
}
