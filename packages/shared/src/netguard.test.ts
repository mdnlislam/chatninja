/**
 * SSRF guard. docs/16 § Crawler: a customer-supplied URL must never reach our own network.
 * The cases are the ones that actually get used: loopback, RFC 1918, the cloud metadata
 * address, IPv6 forms, and IPv4 smuggled inside IPv6.
 */
import { describe, expect, it } from 'vitest';

import { assertPublicUrl, isPublicAddress, SsrfBlockedError } from './netguard';

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254', // cloud metadata
    '100.64.0.1', // CGNAT
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:169.254.169.254',
  ])('rejects %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each(['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.15.0.1', '172.32.0.1', '2606:4700::1111'])(
    'accepts %s',
    (ip) => {
      expect(isPublicAddress(ip)).toBe(true);
    },
  );

  it('rejects a string that is not an IP at all', () => {
    expect(isPublicAddress('not-an-ip')).toBe(false);
  });
});

describe('assertPublicUrl', () => {
  const opts = { allowPrivate: false };

  it('rejects a non-http(s) scheme', async () => {
    await expect(assertPublicUrl('file:///etc/passwd', opts)).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
    await expect(assertPublicUrl('gopher://x', opts)).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it('rejects an IP literal in a private range, without any DNS lookup', async () => {
    await expect(
      assertPublicUrl('http://169.254.169.254/latest/meta-data', opts),
    ).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(assertPublicUrl('http://[::1]:6379/', opts)).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
    await expect(assertPublicUrl('http://127.0.0.1:27017/', opts)).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
  });

  it('rejects localhost by name', async () => {
    await expect(assertPublicUrl('http://localhost:3000/', opts)).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
  });

  it('allows a public IP literal', async () => {
    await expect(assertPublicUrl('https://8.8.8.8/', opts)).resolves.toBeUndefined();
  });

  it('is bypassed only when allowPrivate is set (tests and local dev)', async () => {
    await expect(
      assertPublicUrl('http://127.0.0.1:8080/', { allowPrivate: true }),
    ).resolves.toBeUndefined();
  });
});
