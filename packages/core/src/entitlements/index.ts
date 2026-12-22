/**
 * Feature gating and fair use.
 *
 * docs/11-licensing-onboarding.md § Feature flags and § Enforcement, plus the two product
 * rules from CLAUDE.md that constrain everything here:
 *   - rule 2, pay once: nothing is metered by messages, seats, resolutions or branding;
 *   - rule 3, unlimited seats: there is no seat counter anywhere, blocking or otherwise.
 *
 * Features are hard gates. Limits are soft: docs/02 § Commercial says fair use warns at
 * 80%, slows the crawl queue at 100%, and NEVER disables a published bot. So `checkLimit`
 * returns a status for the UI to render, and there is deliberately no function here that
 * turns a limit into a refusal.
 */
import { FeatureNotAvailableError, type AccountLimits, type FeatureFlag } from '@chatninja/shared';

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

/** Throws a 403 problem document when the plan does not include `flag`. */
export function requireFeature(account: EntitledAccount, flag: FeatureFlag): void {
  if (!hasFeature(account, flag)) throw new FeatureNotAvailableError(flag);
}

export type LimitStatus = 'ok' | 'warning' | 'exceeded';

export interface LimitCheck {
  status: LimitStatus;
  used: number;
  limit: number;
  /** 0–1+; may exceed 1, since a limit never truncates existing content. */
  ratio: number;
}

/** docs/02 § Commercial: warn at 80%, throttle at 100%, never disable. */
export function checkLimit(used: number, limit: number): LimitCheck {
  const ratio = limit <= 0 ? 0 : used / limit;
  const status: LimitStatus = ratio >= 1 ? 'exceeded' : ratio >= 0.8 ? 'warning' : 'ok';
  return { status, used, limit, ratio };
}

export function limitFor(account: EntitledAccount, key: keyof AccountLimits): number {
  return account.limits[key];
}

/**
 * Whether one more bot may be created. This is the one limit that *is* a hard gate,
 * because docs/11 acceptance L2 requires a Starter account creating a third bot to be
 * blocked with an upgrade modal. Content limits stay soft.
 */
export function canCreateBot(account: EntitledAccount, currentBotCount: number): boolean {
  return currentBotCount < account.limits.bots;
}
