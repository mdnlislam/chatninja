/**
 * docs/05-ingestion.md § Website crawler (Discovery): canonical URL normalisation, the
 * same-registrable-domain rule, and the binary/non-HTML skip list. These are the rules that
 * decide how much of a tier's page budget one page can consume, so they are asserted rather
 * than assumed.
 */
import { describe, expect, it } from 'vitest';

import {
  contentKindOf,
  contentKindOfUrl,
  domainKey,
  extractLinks,
  isInScope,
  isSameRegistrableDomain,
  matchesGlob,
  normalizeUrl,
  registrableDomain,
} from './urls';

describe('normalizeUrl', () => {
  it('lowercases the host but not the path', () => {
    expect(normalizeUrl('https://Example.COM/Docs/Getting-Started')).toBe(
      'https://example.com/Docs/Getting-Started',
    );
  });

  it('strips the fragment, which never reaches the server', () => {
    expect(normalizeUrl('https://example.com/pricing#refunds')).toBe('https://example.com/pricing');
  });

  it('sorts query parameters so order stops being an identity', () => {
    expect(normalizeUrl('https://example.com/s?b=2&a=1')).toBe(
      normalizeUrl('https://example.com/s?a=1&b=2'),
    );
    expect(normalizeUrl('https://example.com/s?b=2&a=1')).toBe('https://example.com/s?a=1&b=2');
  });

  it('orders repeated parameter names by value, stably', () => {
    expect(normalizeUrl('https://example.com/s?tag=b&tag=a')).toBe(
      'https://example.com/s?tag=a&tag=b',
    );
  });

  it('drops the default port and empty path', () => {
    expect(normalizeUrl('https://example.com:443')).toBe('https://example.com/');
    expect(normalizeUrl('http://example.com:80/x')).toBe('http://example.com/x');
  });

  it('keeps a non-default port', () => {
    expect(normalizeUrl('http://example.com:8080/x')).toBe('http://example.com:8080/x');
  });

  it('strips credentials, which would otherwise be rendered in the sources list', () => {
    expect(normalizeUrl('https://user:pass@example.com/x')).toBe('https://example.com/x');
  });

  it('resolves against the page it was found on', () => {
    expect(normalizeUrl('/pricing', 'https://example.com/docs/intro')).toBe(
      'https://example.com/pricing',
    );
    expect(normalizeUrl('../faq', 'https://example.com/docs/intro')).toBe(
      'https://example.com/faq',
    );
  });

  it('rejects schemes that are links rather than pages', () => {
    expect(normalizeUrl('mailto:hi@example.com')).toBeUndefined();
    expect(normalizeUrl('tel:+15551234')).toBeUndefined();
    expect(normalizeUrl('javascript:void(0)')).toBeUndefined();
    expect(normalizeUrl('  ')).toBeUndefined();
    expect(normalizeUrl('not a url')).toBeUndefined();
  });
});

describe('registrableDomain', () => {
  it('reduces a host to its registrable domain', () => {
    expect(registrableDomain('docs.example.com')).toBe('example.com');
    expect(registrableDomain('example.com')).toBe('example.com');
    expect(registrableDomain('a.b.c.example.com')).toBe('example.com');
  });

  it('handles multi-label public suffixes', () => {
    expect(registrableDomain('shop.example.co.uk')).toBe('example.co.uk');
    expect(registrableDomain('example.co.uk')).toBe('example.co.uk');
    expect(registrableDomain('docs.acme.com.au')).toBe('acme.com.au');
  });

  it('leaves an IP literal alone', () => {
    expect(registrableDomain('127.0.0.1')).toBe('127.0.0.1');
  });
});

describe('isSameRegistrableDomain', () => {
  it('treats a docs subdomain as the same site', () => {
    expect(isSameRegistrableDomain('https://docs.example.com/a', 'https://www.example.com/')).toBe(
      true,
    );
  });

  it('rejects a different site', () => {
    expect(isSameRegistrableDomain('https://evil.com/a', 'https://example.com/')).toBe(false);
  });

  it('does not confuse a suffix match for a domain match', () => {
    expect(isSameRegistrableDomain('https://notexample.com/', 'https://example.com/')).toBe(false);
  });

  it('keys politeness buckets by registrable domain', () => {
    expect(domainKey('https://docs.example.com/a')).toBe(domainKey('https://www.example.com/b'));
  });
});

describe('content kind', () => {
  it('skips binaries but keeps PDFs, which docs/05 parses', () => {
    expect(contentKindOfUrl('https://example.com/logo.png')).toBe('skip');
    expect(contentKindOfUrl('https://example.com/app.js')).toBe('skip');
    expect(contentKindOfUrl('https://example.com/manual.PDF')).toBe('pdf');
    expect(contentKindOfUrl('https://example.com/docs/intro')).toBe('html');
  });

  it('prefers the response Content-Type over the extension', () => {
    expect(contentKindOf('https://example.com/report', 'application/pdf')).toBe('pdf');
    expect(contentKindOf('https://example.com/page', 'text/html; charset=utf-8')).toBe('html');
    expect(contentKindOf('https://example.com/data', 'application/json')).toBe('skip');
    expect(contentKindOf('https://example.com/page.html', undefined)).toBe('html');
  });
});

describe('matchesGlob and isInScope', () => {
  it('treats * as any run of characters, including slashes', () => {
    expect(matchesGlob('https://example.com/docs/*', 'https://example.com/docs/a/b')).toBe(true);
    expect(matchesGlob('*/blog/*', 'https://example.com/blog/post')).toBe(true);
    expect(matchesGlob('https://example.com/docs/*', 'https://example.com/blog/a')).toBe(false);
  });

  it('admits everything on the domain when no include pattern is given', () => {
    expect(isInScope('https://example.com/anything', { startUrl: 'https://example.com/' })).toBe(
      true,
    );
  });

  it('lets exclude beat include', () => {
    const options = {
      startUrl: 'https://example.com/',
      includePatterns: ['https://example.com/docs/*'],
      excludePatterns: ['*/docs/internal/*'],
    };
    expect(isInScope('https://example.com/docs/intro', options)).toBe(true);
    expect(isInScope('https://example.com/docs/internal/secret', options)).toBe(false);
    expect(isInScope('https://example.com/blog/post', options)).toBe(false);
  });

  it('never leaves the registrable domain', () => {
    expect(
      isInScope('https://evil.com/docs/x', {
        startUrl: 'https://example.com/',
        includePatterns: ['*'],
      }),
    ).toBe(false);
  });
});

describe('extractLinks', () => {
  it('canonicalises, resolves and de-duplicates hrefs', () => {
    const html = `
      <a href="/pricing">Pricing</a>
      <a href='/pricing#top'>Pricing again</a>
      <a href="https://example.com/s?b=2&amp;a=1">Search</a>
      <a href=/faq>FAQ</a>
      <a href="mailto:hi@example.com">Mail</a>
    `;
    expect(extractLinks(html, 'https://example.com/docs/intro')).toEqual([
      'https://example.com/pricing',
      'https://example.com/s?a=1&b=2',
      'https://example.com/faq',
    ]);
  });
});
