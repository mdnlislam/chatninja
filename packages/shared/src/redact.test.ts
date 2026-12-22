/**
 * docs/16-security-abuse-privacy.md § Abuse controls (output filter) and § Secrets.
 * One implementation serves both the log redactor and the LLM output filter.
 * Part of the E1 S1 gate.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { REDACTED, redactString, REDACT_LOG_PATHS } from './redact';

const b64url = (n: number) =>
  fc.string({
    minLength: n,
    maxLength: n,
    unit: fc.constantFrom(
      ...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'.split(''),
    ),
  });

describe('redactString', () => {
  it('leaves innocuous text alone', () => {
    expect(redactString('crawled 412 pages in 8s')).toBe('crawled 412 pages in 8s');
  });

  it('removes OpenAI-style keys', () => {
    fc.assert(
      fc.property(b64url(32), (tail) => {
        const out = redactString(`Authorization: Bearer sk-${tail}`);
        expect(out).not.toContain(tail);
        expect(out).toContain(REDACTED);
      }),
      { numRuns: 100 },
    );
  });

  it('removes Anthropic-style keys', () => {
    fc.assert(
      fc.property(b64url(40), (tail) => {
        expect(redactString(`x-api-key: sk-ant-api03-${tail}`)).not.toContain(tail);
      }),
      { numRuns: 100 },
    );
  });

  it('removes Google API keys', () => {
    fc.assert(
      fc.property(b64url(35), (tail) => {
        expect(redactString(`?key=AIza${tail}`)).not.toContain(tail);
      }),
      { numRuns: 100 },
    );
  });

  it('removes AWS access key ids', () => {
    const out = redactString('AKIAIOSFODNN7EXAMPLE is in the payload');
    expect(out).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(out).toContain(REDACTED);
  });

  it('removes JWT-shaped strings', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(redactString(`token=${jwt}`)).not.toContain(jwt);
  });

  it('removes every secret when several appear in one string', () => {
    const out = redactString('sk-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa and AKIAIOSFODNN7EXAMPLE');
    expect(out).not.toMatch(/sk-a{32}/);
    expect(out).not.toContain('AKIAIOSFODNN7EXAMPLE');
  });

  it('is idempotent', () => {
    const once = redactString('sk-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
    expect(redactString(once)).toBe(once);
  });

  it('handles non-string input defensively', () => {
    expect(redactString(undefined)).toBe('');
    expect(redactString(null)).toBe('');
  });

  it('declares the pino redact paths the logger needs', () => {
    for (const path of [
      '*.encryptedSecret',
      '*.apiKey',
      '*.token',
      '*.password',
      'req.headers.cookie',
    ]) {
      expect(REDACT_LOG_PATHS).toContain(path);
    }
  });
});
