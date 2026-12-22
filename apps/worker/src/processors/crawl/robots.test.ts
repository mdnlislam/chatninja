/**
 * docs/05-ingestion.md § Website crawler and acceptance I7: "Robots disallow honored;
 * override requires verified domain (DNS TXT or meta tag)."
 */
import { describe, expect, it } from 'vitest';

import {
  isUrlAllowedByRobots,
  parseRobots,
  robotsPolicy,
  robotsUrlFor,
  ROBOTS_TOKEN,
  USER_AGENT,
} from './robots';

const allows = (text: string, path: string): boolean =>
  isUrlAllowedByRobots(parseRobots(text), `https://example.com${path}`);

describe('parseRobots', () => {
  it('honours a disallow-all', () => {
    const text = 'User-agent: *\nDisallow: /';
    expect(allows(text, '/')).toBe(false);
    expect(allows(text, '/docs/intro')).toBe(false);
  });

  it('treats an empty Disallow as allow-all', () => {
    expect(allows('User-agent: *\nDisallow:', '/anything')).toBe(true);
  });

  it('applies wildcards inside a path', () => {
    const text = 'User-agent: *\nDisallow: /*/private';
    expect(allows(text, '/team/private')).toBe(false);
    expect(allows(text, '/team/public')).toBe(true);
  });

  it('anchors a trailing $', () => {
    const text = 'User-agent: *\nDisallow: /*.pdf$';
    expect(allows(text, '/manual.pdf')).toBe(false);
    expect(allows(text, '/manual.pdf.html')).toBe(true);
  });

  it('lets the longest matching rule win, with Allow taking a tie', () => {
    const text = ['User-agent: *', 'Disallow: /private/', 'Allow: /private/public'].join('\n');
    expect(allows(text, '/private/secret')).toBe(false);
    expect(allows(text, '/private/public/page')).toBe(true);
  });

  it('matches our own group in preference to the wildcard group', () => {
    const text = [
      'User-agent: *',
      'Disallow: /',
      '',
      `User-agent: ${ROBOTS_TOKEN}`,
      'Disallow: /admin',
    ].join('\n');
    expect(allows(text, '/docs')).toBe(true);
    expect(allows(text, '/admin/users')).toBe(false);
  });

  it('shares one rule block across consecutive user-agent lines', () => {
    const text = ['User-agent: googlebot', `User-agent: ${ROBOTS_TOKEN}`, 'Disallow: /x'].join(
      '\n',
    );
    expect(allows(text, '/x/y')).toBe(false);
  });

  it('ignores comments and unknown fields', () => {
    const text = ['# hello', 'User-agent: *  # everyone', 'Host: example.com', 'Disallow: /x'].join(
      '\n',
    );
    expect(allows(text, '/x')).toBe(false);
    expect(allows(text, '/y')).toBe(true);
  });

  it('collects file-global Sitemap directives and a crawl delay', () => {
    const rules = parseRobots(
      [
        'Sitemap: https://example.com/sitemap_index.xml',
        'User-agent: *',
        'Crawl-delay: 5',
        'Disallow: /x',
      ].join('\n'),
    );
    expect(rules.sitemaps).toEqual(['https://example.com/sitemap_index.xml']);
    expect(rules.crawlDelaySeconds).toBe(5);
  });

  it('constrains nothing when no group addresses us', () => {
    const rules = parseRobots('User-agent: googlebot\nDisallow: /');
    expect(rules.unconstrained).toBe(true);
    expect(isUrlAllowedByRobots(rules, 'https://example.com/anything')).toBe(true);
  });

  it('matches robots patterns against the query string too', () => {
    expect(allows('User-agent: *\nDisallow: /*?print=', '/page?print=1')).toBe(false);
  });
});

describe('robotsPolicy', () => {
  it('obeys robots when the source asks it to', () => {
    expect(robotsPolicy({ respectRobots: true, domainVerified: false })).toEqual({
      obey: true,
      reason: 'respected',
    });
  });

  it('honours an override only on a verified domain (I7)', () => {
    expect(robotsPolicy({ respectRobots: false, domainVerified: true })).toEqual({
      obey: false,
      reason: 'overridden-verified',
    });
  });

  it('ignores an override on an unverified domain, and says why', () => {
    expect(robotsPolicy({ respectRobots: false, domainVerified: false })).toEqual({
      obey: true,
      reason: 'override-denied-unverified',
    });
  });
});

describe('robotsUrlFor', () => {
  it('always resolves to the origin root', () => {
    expect(robotsUrlFor('https://example.com/docs/deep/page?x=1')).toBe(
      'https://example.com/robots.txt',
    );
  });
});

describe('USER_AGENT', () => {
  it('is the exact string docs/05 publishes, since sites allow-list it', () => {
    expect(USER_AGENT).toBe('ChatNinjaBot/1.0 (+https://chatninja.ai/bot)');
  });
});
