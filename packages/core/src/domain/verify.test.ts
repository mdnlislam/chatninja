import { createServer } from 'node:http';

import { describe, expect, it } from 'vitest';

import {
  DOMAIN_VERIFY_META,
  domainVerifyToken,
  htmlHasVerifyMeta,
  verifyDomainOwnership,
} from './verify';

describe('domainVerifyToken', () => {
  it('is stable for the same account and host, and host-case-insensitive', () => {
    const a = domainVerifyToken('acc1', 'Example.COM');
    const b = domainVerifyToken('acc1', 'example.com');
    expect(a).toBe(b);
    expect(a).toHaveLength(32);
  });

  it("changes when the account changes, so one customer cannot reuse another's tag", () => {
    expect(domainVerifyToken('acc1', 'example.com')).not.toBe(
      domainVerifyToken('acc2', 'example.com'),
    );
  });
});

describe('htmlHasVerifyMeta', () => {
  it('finds the tag regardless of attribute order', () => {
    const token = 'abc';
    expect(htmlHasVerifyMeta(`<meta name="${DOMAIN_VERIFY_META}" content="${token}">`, token)).toBe(
      true,
    );
    expect(htmlHasVerifyMeta(`<meta content="${token}" name="${DOMAIN_VERIFY_META}">`, token)).toBe(
      true,
    );
    expect(htmlHasVerifyMeta(`<meta name="${DOMAIN_VERIFY_META}" content="nope">`, token)).toBe(
      false,
    );
  });
});

describe('verifyDomainOwnership', () => {
  it('accepts a homepage that carries the derived meta token', async () => {
    const accountId = 'acc-meta';
    const server = createServer((_req, res) => {
      const token = domainVerifyToken(accountId, '127.0.0.1');
      const html = `<!doctype html><meta name="${DOMAIN_VERIFY_META}" content="${token}"><title>ok</title>`;
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('expected a TCP port');
    try {
      await expect(
        verifyDomainOwnership(accountId, `http://127.0.0.1:${address.port}/docs`),
      ).resolves.toBe(true);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it('rejects a host that has neither TXT nor meta', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><title>nope</title></html>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('expected a TCP port');
    try {
      await expect(
        verifyDomainOwnership('acc-none', `http://127.0.0.1:${address.port}/`),
      ).resolves.toBe(false);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it('rejects a non-http URL rather than throwing', async () => {
    await expect(verifyDomainOwnership('acc', 'ftp://example.com')).resolves.toBe(false);
    await expect(verifyDomainOwnership('acc', 'not a url')).resolves.toBe(false);
  });
});
