/**
 * docs/05-ingestion.md § Website crawler: "fetch `sitemap.xml` and nested sitemaps".
 * Acceptance I1 is a 1,000-page sitemap site, so index recursion and the entry budget are
 * the difference between crawling a site and crawling its front page.
 */
import { describe, expect, it, vi } from 'vitest';

import { discoverSitemapEntries, parseSitemap, sitemapRoots } from './sitemap';

const urlset = (...locs: string[]): string =>
  `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs
    .map((loc) => `<url><loc>${loc}</loc></url>`)
    .join('')}</urlset>`;

const index = (...locs: string[]): string =>
  `<?xml version="1.0"?><sitemapindex>${locs
    .map((loc) => `<sitemap><loc>${loc}</loc></sitemap>`)
    .join('')}</sitemapindex>`;

describe('parseSitemap', () => {
  it('reads a 1,000-entry urlset, which is I1', () => {
    const locs = Array.from({ length: 1000 }, (_, i) => `https://example.com/p/${i + 1}`);
    const parsed = parseSitemap(urlset(...locs));
    expect(parsed.entries).toHaveLength(1000);
    expect(parsed.children).toHaveLength(0);
  });

  it('reads page entries with their lastmod', () => {
    const xml = `<urlset><url><loc>https://example.com/a</loc><lastmod>2026-01-02</lastmod></url></urlset>`;
    expect(parseSitemap(xml)).toEqual({
      entries: [{ url: 'https://example.com/a', lastModified: '2026-01-02' }],
      children: [],
    });
  });

  it('separates a sitemap index from a urlset', () => {
    expect(parseSitemap(index('https://example.com/pages.xml'))).toEqual({
      entries: [],
      children: ['https://example.com/pages.xml'],
    });
  });

  it('unwraps CDATA and decodes entities in a loc', () => {
    const xml = `<urlset><url><loc><![CDATA[https://example.com/s?b=2&amp;a=1]]></loc></url></urlset>`;
    expect(parseSitemap(xml).entries[0]?.url).toBe('https://example.com/s?a=1&b=2');
  });

  it('normalises entries, so a sitemap cannot smuggle in duplicates', () => {
    const parsed = parseSitemap(urlset('https://Example.com/A#top'));
    expect(parsed.entries[0]?.url).toBe('https://example.com/A');
  });

  it('resolves a relative loc against the sitemap it came from', () => {
    const parsed = parseSitemap(
      '<urlset><url><loc>/a</loc></url></urlset>',
      'https://example.com/sitemap.xml',
    );
    expect(parsed.entries[0]?.url).toBe('https://example.com/a');
  });

  it('skips a block with no loc rather than failing the whole file', () => {
    const xml = `<urlset><url><lastmod>2026-01-01</lastmod></url><url><loc>https://example.com/a</loc></url></urlset>`;
    expect(parseSitemap(xml).entries).toHaveLength(1);
  });
});

describe('discoverSitemapEntries', () => {
  it('recurses through nested sitemap indexes', async () => {
    const files: Record<string, string> = {
      'https://example.com/sitemap.xml': index(
        'https://example.com/a.xml',
        'https://example.com/nested.xml',
      ),
      'https://example.com/nested.xml': index('https://example.com/b.xml'),
      'https://example.com/a.xml': urlset('https://example.com/1', 'https://example.com/2'),
      'https://example.com/b.xml': urlset('https://example.com/3'),
    };
    const load = vi.fn((url: string) => Promise.resolve(files[url]));

    const entries = await discoverSitemapEntries(['https://example.com/sitemap.xml'], load, {
      maxEntries: 100,
    });

    expect(entries.map((entry) => entry.url).sort()).toEqual([
      'https://example.com/1',
      'https://example.com/2',
      'https://example.com/3',
    ]);
  });

  it('stops at the entry budget, so maxPages bounds discovery too', async () => {
    const load = () =>
      Promise.resolve(
        urlset('https://example.com/1', 'https://example.com/2', 'https://example.com/3'),
      );
    const entries = await discoverSitemapEntries(['https://example.com/sitemap.xml'], load, {
      maxEntries: 2,
    });
    expect(entries).toHaveLength(2);
  });

  it('does not loop on a sitemap that points at itself', async () => {
    const load = vi.fn(() => Promise.resolve(index('https://example.com/sitemap.xml')));
    const entries = await discoverSitemapEntries(['https://example.com/sitemap.xml'], load, {
      maxEntries: 10,
    });
    expect(entries).toEqual([]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('stops descending at the depth ceiling', async () => {
    // Every file is an index pointing one level deeper; without the ceiling this never ends.
    const load = vi.fn((url: string) => {
      const depth = Number(/(\d+)/.exec(url)?.[1] ?? '0');
      return Promise.resolve(index(`https://example.com/${depth + 1}.xml`));
    });
    await discoverSitemapEntries(['https://example.com/0.xml'], load, {
      maxEntries: 10,
      maxDepth: 2,
    });
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('survives a missing child sitemap', async () => {
    const files: Record<string, string> = {
      'https://example.com/sitemap.xml': index(
        'https://example.com/gone.xml',
        'https://example.com/ok.xml',
      ),
      'https://example.com/ok.xml': urlset('https://example.com/1'),
    };
    const entries = await discoverSitemapEntries(
      ['https://example.com/sitemap.xml'],
      (url) => Promise.resolve(files[url]),
      { maxEntries: 10 },
    );
    expect(entries.map((entry) => entry.url)).toEqual(['https://example.com/1']);
  });
});

describe('sitemapRoots', () => {
  it('puts robots-declared sitemaps ahead of the conventional location', () => {
    expect(
      sitemapRoots('https://example.com/docs', ['https://example.com/sitemap_index.xml']),
    ).toEqual(['https://example.com/sitemap_index.xml', 'https://example.com/sitemap.xml']);
  });

  it('falls back to /sitemap.xml when robots declares none', () => {
    expect(sitemapRoots('https://example.com/docs/page', [])).toEqual([
      'https://example.com/sitemap.xml',
    ]);
  });
});
