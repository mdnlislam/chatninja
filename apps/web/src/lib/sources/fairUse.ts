/**
 * Fair use for a bot's ingested content: pages per bot and characters per bot, per tier.
 *
 * docs/05-ingestion.md § Fair use: "At 80%: banner. At 100%: crawl stops with a clear
 * message and an upgrade CTA; existing content stays live." docs/02-decisions.md §
 * Commercial says the same thing from the other side: "warning banner at 80%, slower crawl
 * queue at 100%, never a disabled bot."
 *
 * Which is why nothing in this module throws, and there is no function here that turns a
 * limit into a refusal. A source created over the line is still created — it is parked at
 * `paused` with a message, its bot keeps answering, and its already-ingested content stays
 * live. The only thing that stops is new ingestion.
 *
 * The module is pure so the 80/100 boundaries are unit-testable without a database; the
 * queries that feed it live in ./queries.
 */
import { checkLimit, type LimitCheck, type LimitStatus } from '@chatninja/core/entitlements';
import type { AccountLimits } from '@chatninja/shared';

import type { CreateSourceInput } from '@/lib/sources/schemas';

/** The two dimensions docs/05 § Fair use meters, summed across a bot's sources. */
export interface FairUseUsage {
  pages: number;
  characters: number;
}

export interface FairUseReport {
  /** The worse of the two dimensions — the meter the UI renders. */
  status: LimitStatus;
  pages: LimitCheck;
  characters: LimitCheck;
  /** Pages this bot may still ingest. Never negative: an over-limit bot has zero budget. */
  remainingPages: number;
  /** Plain-language message for the banner, or null when the bot is comfortably inside. */
  message: string | null;
}

/** Matches the `maxPages` default on the website sub-schema in packages/db. */
export const DEFAULT_MAX_PAGES = 100;

export function sumUsage(sources: readonly { pages: number; characters: number }[]): FairUseUsage {
  return sources.reduce<FairUseUsage>(
    (total, source) => ({
      pages: total.pages + source.pages,
      characters: total.characters + source.characters,
    }),
    { pages: 0, characters: 0 },
  );
}

/**
 * What a new source adds to the meter *before* anything is fetched.
 *
 * A crawl is absent from this on purpose: its page count is discovered, not declared, so
 * charging its `maxPages` up front would park a second website source at `paused` on a bot
 * that has ingested nothing. The crawl's budget is enforced instead by clamping `maxPages`
 * to what is left (see clampMaxPages), which is how docs/05's "crawl stops" reads in
 * practice — it stops at the page that exhausts the allowance, not before the first one.
 */
export function projectedCost(input: CreateSourceInput): FairUseUsage {
  switch (input.type) {
    case 'website':
      return { pages: 0, characters: 0 };
    case 'url':
      return { pages: 1, characters: 0 };
    case 'text':
      return { pages: 1, characters: input.text.length };
    case 'qna':
      // docs/05 § Text and Q&A: one document, one authoritative chunk.
      return { pages: 1, characters: input.question.length + input.answer.length };
  }
}

const WORST_FIRST: readonly LimitStatus[] = ['exceeded', 'warning', 'ok'];

function worst(a: LimitStatus, b: LimitStatus): LimitStatus {
  return WORST_FIRST[Math.min(WORST_FIRST.indexOf(a), WORST_FIRST.indexOf(b))] ?? 'ok';
}

const formatNumber = (value: number): string => value.toLocaleString('en-US');

function describe(status: LimitStatus, pages: LimitCheck, characters: LimitCheck): string | null {
  if (status === 'ok') return null;

  // Name the dimension that actually tripped, so the banner tells the owner what to fix.
  const tripped = pages.status === status ? 'pages' : 'characters';
  const check = tripped === 'pages' ? pages : characters;
  const used = `${formatNumber(check.used)} of ${formatNumber(check.limit)} ${tripped}`;

  if (status === 'exceeded') {
    return (
      `This bot has reached its fair-use limit (${used}). New content is paused and can be ` +
      `resumed with a re-sync after you upgrade. Everything already ingested stays live and ` +
      `your bot keeps answering.`
    );
  }
  return (
    `This bot has used ${Math.round(check.ratio * 100)}% of its fair-use allowance (${used}). ` +
    `Ingestion continues; upgrade for more room.`
  );
}

export function evaluateFairUse(usage: FairUseUsage, limits: AccountLimits): FairUseReport {
  const pages = checkLimit(usage.pages, limits.pagesPerBot);
  const characters = checkLimit(usage.characters, limits.charsPerBot);
  const status = worst(pages.status, characters.status);

  return {
    status,
    pages,
    characters,
    remainingPages: Math.max(limits.pagesPerBot - usage.pages, 0),
    message: describe(status, pages, characters),
  };
}

/**
 * The crawl budget stored on a new website source. docs/05 § Website crawler calls
 * `maxPages` a "tier cap", so a request for more than the tier allows is clamped rather
 * than rejected — and clamped again to the pages this bot has left, so one crawl cannot
 * spend an allowance the bot's other sources have already used.
 */
export function clampMaxPages(requested: number | undefined, report: FairUseReport): number {
  return Math.min(requested ?? DEFAULT_MAX_PAGES, report.pages.limit, report.remainingPages);
}

/** Over the line means the new source is parked rather than queued. Never disabled. */
export function isPaused(report: FairUseReport): boolean {
  return report.status === 'exceeded';
}
