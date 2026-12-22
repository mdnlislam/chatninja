import { describe, expect, it } from 'vitest';

import { parseServerEnv } from './env';

const base: NodeJS.ProcessEnv = {
  APP_URL: 'http://localhost:3000',
  API_URL: 'http://localhost:3000',
  CDN_URL: 'http://localhost:3000',
  HOSTED_BOTS_URL: 'http://localhost:3000',
  NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
  NEXT_PUBLIC_CDN_URL: 'http://localhost:3000',
  MONGODB_URI: 'mongodb://localhost',
  MONGODB_DB: 'cn',
  REDIS_URL: 'redis://localhost',
  QDRANT_URL: 'http://localhost:6333',
  MASTER_KEY: Buffer.alloc(32, 1).toString('base64'),
  IP_HASH_SALT_SECRET: 'x',
  EMAIL_FROM: 'a@b.co',
};

/** With no secret, `verifyTurnstile` accepts the literal token `pass` — fine for tests, fatal in production. */
function productionIssues(extra: NodeJS.ProcessEnv): string {
  try {
    parseServerEnv({ ...base, APP_ENV: 'production', ...extra });
    return '';
  } catch (error) {
    return (error as Error).message;
  }
}

describe('turnstile secret in production', () => {
  it('is required, so the captcha cannot degrade to the string "pass"', () => {
    expect(productionIssues({})).toMatch(/TURNSTILE_SECRET_KEY/);
  });

  it('rejects the test placeholder', () => {
    expect(productionIssues({ TURNSTILE_SECRET_KEY: 'test' })).toMatch(/TURNSTILE_SECRET_KEY/);
  });

  it('is accepted when a real secret is set', () => {
    expect(productionIssues({ TURNSTILE_SECRET_KEY: '0x4AAAAAAAreal' })).not.toMatch(
      /TURNSTILE_SECRET_KEY/,
    );
  });

  it('is not required outside production', () => {
    expect(() => parseServerEnv(base)).not.toThrow();
  });
});
