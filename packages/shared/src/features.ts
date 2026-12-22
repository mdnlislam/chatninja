/**
 * Tiers, feature flags and limits — the vocabulary of docs/01-product.md § Tiers and
 * docs/11-licensing-onboarding.md § Feature flags.
 *
 * These live in `shared` rather than in the account model because three packages need them
 * without depending on the database: the entitlement helpers in core, the gating middleware
 * in the web app, and (from E2) the trial-key check in the gateway.
 *
 * CLAUDE.md rules 2 and 3 constrain this list: nothing here meters messages, seats,
 * resolutions or branding, and there is no seat limit of any kind.
 */
export const TIERS = ['none', 'starter', 'pro', 'agency'] as const;
export type Tier = (typeof TIERS)[number];

export const FEATURE_FLAGS = [
  'badge_removal',
  'inbox_routing',
  'channels',
  'tools',
  'rich_messages',
  'typing_preview',
  'analytics_full',
  'notion',
  'importer',
  'scheduled_recrawl',
  'workspaces',
  'white_label',
  'custom_domains',
] as const;
export type FeatureFlag = (typeof FEATURE_FLAGS)[number];

export interface AccountLimits {
  bots: number;
  charsPerBot: number;
  pagesPerBot: number;
  concurrentVisitors: number;
}

/** docs/01-product.md § Tiers. One-time prices, in integer cents (CLAUDE.md). */
export const TIER_PRICE_CENTS: Record<Tier, number> = {
  none: 0,
  starter: 5900,
  pro: 12900,
  agency: 24900,
};

export const TIER_LIMITS: Record<Tier, AccountLimits> = {
  none: { bots: 1, charsPerBot: 200_000, pagesPerBot: 20, concurrentVisitors: 20 },
  starter: { bots: 2, charsPerBot: 5_000_000, pagesPerBot: 500, concurrentVisitors: 500 },
  pro: { bots: 10, charsPerBot: 20_000_000, pagesPerBot: 3_000, concurrentVisitors: 2_000 },
  agency: { bots: 50, charsPerBot: 50_000_000, pagesPerBot: 15_000, concurrentVisitors: 10_000 },
};

export const TIER_FEATURES: Record<Tier, readonly FeatureFlag[]> = {
  none: [],
  starter: [],
  pro: [
    'badge_removal',
    'inbox_routing',
    'channels',
    'tools',
    'rich_messages',
    'analytics_full',
    'typing_preview',
    'notion',
    'importer',
    'scheduled_recrawl',
  ],
  agency: [...FEATURE_FLAGS],
};

export function isTier(value: unknown): value is Tier {
  return typeof value === 'string' && (TIERS as readonly string[]).includes(value);
}

export function isFeatureFlag(value: unknown): value is FeatureFlag {
  return typeof value === 'string' && (FEATURE_FLAGS as readonly string[]).includes(value);
}
