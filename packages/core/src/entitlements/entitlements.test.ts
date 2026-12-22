/**
 * docs/11-licensing-onboarding.md § Feature flags · docs/02 § Commercial (fair use)
 * CLAUDE.md rules 2 and 3.
 */
import { FeatureNotAvailableError } from '@chatninja/shared';
import { describe, expect, it } from 'vitest';

import {
  canCreateBot,
  checkLimit,
  hasFeature,
  requireFeature,
  type EntitledAccount,
} from './index';

const pro: EntitledAccount = {
  tier: 'pro',
  features: new Map([
    ['badge_removal', true],
    ['channels', true],
  ]),
  limits: { bots: 10, charsPerBot: 20_000_000, pagesPerBot: 3_000, concurrentVisitors: 2_000 },
};

const starter: EntitledAccount = {
  tier: 'starter',
  features: {},
  limits: { bots: 2, charsPerBot: 5_000_000, pagesPerBot: 500, concurrentVisitors: 500 },
};

describe('features', () => {
  it('reads a Map (hydrated document) and a plain object (lean result) alike', () => {
    expect(hasFeature(pro, 'badge_removal')).toBe(true);
    expect(hasFeature(starter, 'badge_removal')).toBe(false);
    expect(hasFeature({ ...pro, features: { channels: true } }, 'channels')).toBe(true);
  });

  it('treats an absent flag as off', () => {
    expect(hasFeature(pro, 'white_label')).toBe(false);
  });

  it('requireFeature throws a 403 problem for a missing feature', () => {
    expect(() => requireFeature(pro, 'badge_removal')).not.toThrow();

    const thrown = (() => {
      try {
        requireFeature(starter, 'channels');
        return undefined;
      } catch (error) {
        return error;
      }
    })();

    expect(thrown).toBeInstanceOf(FeatureNotAvailableError);
    expect((thrown as FeatureNotAvailableError).status).toBe(403);
    expect((thrown as FeatureNotAvailableError).toProblem().code).toBe('feature_not_available');
  });
});

describe('fair use is soft', () => {
  it('warns at 80% and reports exceeded at 100%, never refusing', () => {
    expect(checkLimit(100, 500).status).toBe('ok');
    expect(checkLimit(400, 500).status).toBe('warning');
    expect(checkLimit(500, 500).status).toBe('exceeded');
    // Above the cap is a reportable state, not an error: existing content stays live.
    expect(checkLimit(900, 500).status).toBe('exceeded');
    expect(checkLimit(900, 500).ratio).toBe(1.8);
  });

  it('handles a zero limit without dividing by zero', () => {
    expect(checkLimit(5, 0)).toMatchObject({ status: 'ok', ratio: 0 });
  });
});

describe('bot count is the one hard gate (docs/11 L2)', () => {
  it('blocks a Starter account at its third bot', () => {
    expect(canCreateBot(starter, 0)).toBe(true);
    expect(canCreateBot(starter, 1)).toBe(true);
    expect(canCreateBot(starter, 2)).toBe(false);
  });

  it('lets Pro go to ten', () => {
    expect(canCreateBot(pro, 9)).toBe(true);
    expect(canCreateBot(pro, 10)).toBe(false);
  });
});
