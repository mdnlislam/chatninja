/**
 * The 80% and 100% boundaries of docs/05 § Fair use, and the rule that neither of them ever
 * becomes a refusal (docs/02 § Commercial: "never a disabled bot").
 *
 * Relative imports, not the `@/` alias: the root vitest config resolves the workspace
 * package aliases but not apps/web's path alias, and adding it there is the integrator's
 * call, not this file's.
 */
import type { AccountLimits } from '@chatninja/shared';
import { describe, expect, it } from 'vitest';

import {
  clampMaxPages,
  evaluateFairUse,
  isPaused,
  projectedCost,
  sumUsage,
  DEFAULT_MAX_PAGES,
} from './fairUse';
import type { CreateSourceInput } from './schemas';

const limits: AccountLimits = {
  bots: 2,
  charsPerBot: 1_000,
  pagesPerBot: 100,
  concurrentVisitors: 50,
};

describe('sumUsage', () => {
  it('adds both dimensions across a bot’s sources', () => {
    expect(
      sumUsage([
        { pages: 3, characters: 100 },
        { pages: 7, characters: 250 },
      ]),
    ).toEqual({ pages: 10, characters: 350 });
  });

  it('is zero for a bot with no sources', () => {
    expect(sumUsage([])).toEqual({ pages: 0, characters: 0 });
  });
});

describe('projectedCost', () => {
  it('charges a crawl nothing up front, because its page count is discovered', () => {
    const input = {
      type: 'website',
      startUrl: 'https://example.com',
      includePatterns: [],
      excludePatterns: [],
      render: false,
      respectRobots: true,
    } satisfies CreateSourceInput;
    expect(projectedCost(input)).toEqual({ pages: 0, characters: 0 });
  });

  it('charges text and Q&A their exact character count', () => {
    expect(projectedCost({ type: 'text', text: 'abcde' })).toEqual({ pages: 1, characters: 5 });
    expect(projectedCost({ type: 'qna', question: 'ab', answer: 'cde' })).toEqual({
      pages: 1,
      characters: 5,
    });
  });

  it('charges a single URL one page', () => {
    expect(
      projectedCost({ type: 'url', url: 'https://example.com/pricing', render: false }),
    ).toEqual({ pages: 1, characters: 0 });
  });
});

describe('evaluateFairUse', () => {
  it('stays quiet below 80%', () => {
    const report = evaluateFairUse({ pages: 50, characters: 500 }, limits);
    expect(report.status).toBe('ok');
    expect(report.message).toBeNull();
    expect(isPaused(report)).toBe(false);
  });

  it('warns from 80% and keeps ingesting', () => {
    const report = evaluateFairUse({ pages: 80, characters: 0 }, limits);
    expect(report.status).toBe('warning');
    expect(report.message).toContain('80%');
    expect(report.message).toContain('Ingestion continues');
    // docs/02: a warning never pauses anything.
    expect(isPaused(report)).toBe(false);
  });

  it('trips on characters independently of pages', () => {
    const report = evaluateFairUse({ pages: 1, characters: 1_000 }, limits);
    expect(report.status).toBe('exceeded');
    expect(report.pages.status).toBe('ok');
    expect(report.message).toContain('characters');
  });

  it('at 100% names the limit, promises existing content stays live, and points at upgrade', () => {
    const report = evaluateFairUse({ pages: 100, characters: 0 }, limits);
    expect(report.status).toBe('exceeded');
    expect(isPaused(report)).toBe(true);
    expect(report.message).toContain('100 pages');
    expect(report.message).toContain('stays live');
    expect(report.message).toContain('upgrade');
  });

  it('reports remaining pages, never negative', () => {
    expect(evaluateFairUse({ pages: 30, characters: 0 }, limits).remainingPages).toBe(70);
    expect(evaluateFairUse({ pages: 420, characters: 0 }, limits).remainingPages).toBe(0);
  });
});

describe('clampMaxPages', () => {
  it('applies the model default when the caller names no budget', () => {
    const report = evaluateFairUse({ pages: 0, characters: 0 }, { ...limits, pagesPerBot: 5_000 });
    expect(clampMaxPages(undefined, report)).toBe(DEFAULT_MAX_PAGES);
  });

  it('clamps a request above the tier cap down to it (docs/05 § Website crawler)', () => {
    const report = evaluateFairUse({ pages: 0, characters: 0 }, limits);
    expect(clampMaxPages(50_000, report)).toBe(100);
  });

  it('clamps again to the pages this bot has left, so sources cannot overspend together', () => {
    const report = evaluateFairUse({ pages: 90, characters: 0 }, limits);
    expect(clampMaxPages(100, report)).toBe(10);
  });

  it('is zero for a bot already over the line', () => {
    const report = evaluateFairUse({ pages: 100, characters: 0 }, limits);
    expect(clampMaxPages(100, report)).toBe(0);
  });
});
