/**
 * CLAUDE.md § Working protocol: "Use `.env.example` with every variable documented."
 * This asserts the promise in both directions, so a new variable cannot be added to
 * the schema without documenting it, or documented without being validated.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseServerEnv, SERVER_ENV_KEYS, serverEnvSchema } from '../../packages/shared/src/env.js';

const examplePath = fileURLToPath(new URL('../../.env.example', import.meta.url));
const exampleText = readFileSync(examplePath, 'utf8');

const exampleEntries = exampleText
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '' && !line.startsWith('#'))
  .map((line) => {
    const eq = line.indexOf('=');
    return [line.slice(0, eq), line.slice(eq + 1).replace(/^"(.*)"$/, '$1')] as const;
  });

const exampleKeys = exampleEntries.map(([k]) => k);
const exampleEnv = Object.fromEntries(exampleEntries);

describe('.env.example ↔ serverEnvSchema parity', () => {
  it('documents every variable the schema validates', () => {
    const undocumented = SERVER_ENV_KEYS.filter((key) => !exampleKeys.includes(key));
    expect(undocumented, 'add these to .env.example').toEqual([]);
  });

  it('validates every variable .env.example documents', () => {
    const unvalidated = exampleKeys.filter((key) => !SERVER_ENV_KEYS.includes(key));
    expect(unvalidated, 'add these to packages/shared/src/env.ts').toEqual([]);
  });

  it('declares no variable twice', () => {
    expect(new Set(exampleKeys).size).toBe(exampleKeys.length);
  });

  it('parses .env.example as-is, so a fresh clone boots', () => {
    expect(() => parseServerEnv(exampleEnv)).not.toThrow();
  });
});

describe('environment validation', () => {
  it('rejects a MASTER_KEY that is not 32 bytes', () => {
    const result = serverEnvSchema.safeParse({ ...exampleEnv, MASTER_KEY: 'c2hvcnQ=' });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('MASTER_KEY');
  });

  it('rejects console email in production', () => {
    const result = serverEnvSchema.safeParse({
      ...exampleEnv,
      NODE_ENV: 'production',
      EMAIL_PROVIDER: 'console',
      COOKIE_DOMAIN: '.chatninja.ai',
      SENTRY_DSN: 'https://example.ingest.sentry.io/1',
    });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('EMAIL_PROVIDER');
  });

  it('requires COOKIE_DOMAIN and SENTRY_DSN in production', () => {
    const result = serverEnvSchema.safeParse({
      ...exampleEnv,
      NODE_ENV: 'production',
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_x',
    });
    expect(result.success).toBe(false);
    const issues = JSON.stringify(result.error?.issues);
    expect(issues).toContain('COOKIE_DOMAIN');
    expect(issues).toContain('SENTRY_DSN');
  });

  it('requires SMTP_URL when EMAIL_PROVIDER=smtp', () => {
    const result = serverEnvSchema.safeParse({
      ...exampleEnv,
      EMAIL_PROVIDER: 'smtp',
      SMTP_URL: '',
    });
    expect(result.success).toBe(false);
  });

  it('coerces numeric and boolean variables', () => {
    const parsed = parseServerEnv({
      ...exampleEnv,
      PORT: '4000',
      ENABLE_QUEUE_UI: 'true',
      METRICS_ENABLED: '0',
    });
    expect(parsed.PORT).toBe(4000);
    expect(parsed.ENABLE_QUEUE_UI).toBe(true);
    expect(parsed.METRICS_ENABLED).toBe(false);
  });
});
