/**
 * docs/11-licensing-onboarding.md § Feature flags · docs/02 § Commercial (fair use)
 * CLAUDE.md rules 2 and 3.
 */
import { describe, expect, it } from 'vitest';

import { canCreateBot, hasFeature, type EntitledAccount } from './index';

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
