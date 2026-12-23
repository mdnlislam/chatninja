/**
 * Feature gating and fair use.
 *
 * docs/11-licensing-onboarding.md § Feature flags and § Enforcement, plus the two product
 * rules from CLAUDE.md that constrain everything here:
 *   - rule 2, pay once: nothing is metered by messages, seats, resolutions or branding;
 *   - rule 3, unlimited seats: there is no seat counter anywhere, blocking or otherwise.
 *
 * Features are hard gates, and so is the bot count. Nothing else is limited.
 */
import type { AccountLimits, FeatureFlag } from '@chatninja/shared';

/** The shape entitlement checks need — satisfied by an account document or a lean object. */
export interface EntitledAccount {
  tier: string;
  features: Map<string, boolean> | Record<string, boolean>;
  limits: AccountLimits;
}

function featureValue(account: EntitledAccount, flag: string): boolean {
  const { features } = account;
  // A lean() result is a plain object; a hydrated document is a Map.
  return features instanceof Map ? features.get(flag) === true : features[flag] === true;
}

export function hasFeature(account: EntitledAccount, flag: FeatureFlag): boolean {
  return featureValue(account, flag);
}

/**
 * Whether one more bot may be created. This is the one limit that *is* a hard gate,
 * because docs/11 acceptance L2 requires a Starter account creating a third bot to be
 * blocked with an upgrade modal.
 */
export function canCreateBot(account: EntitledAccount, currentBotCount: number): boolean {
  return currentBotCount < account.limits.bots;
}
