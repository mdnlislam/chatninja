/**
 * docs/16-security-abuse-privacy.md § Secrets. Wave 1 of the E1 test order; part of S1.
 *
 * Each case is an escape route a real leak has taken in some codebase: string coercion,
 * a template literal, JSON.stringify of a containing object, util.inspect, object spread.
 */
import { inspect } from 'node:util';

import { createLogger, REDACTED } from '@chatninja/shared';
import { describe, expect, it } from 'vitest';

import { isSecret, Secret } from './secret';

const PLAINTEXT = 'sk-super-secret-value-0123456789';
const secret = new Secret(PLAINTEXT, 'openai-chat');

describe('Secret', () => {
  it('reveals the plaintext only through reveal()', () => {
    expect(secret.reveal()).toBe(PLAINTEXT);
  });

  it('redacts String() and toString()', () => {
    expect(String(secret)).toBe(REDACTED);
    expect(secret.toString()).toBe(REDACTED);
  });

  it('redacts template interpolation', () => {
    // Interpolating a Secret is exactly the mistake this type defends against, so the
    // lint rule that forbids it is disabled here on purpose.
    // eslint-disable-next-line @typescript-eslint/restrict-template-expressions
    expect(`key=${secret}`).toBe(`key=${REDACTED}`);
  });

  it('redacts concatenation', () => {
    expect('key=' + String(secret)).toBe(`key=${REDACTED}`);
  });

  it('redacts JSON.stringify, directly and when nested', () => {
    expect(JSON.stringify(secret)).toBe(`"${REDACTED}"`);
    expect(JSON.stringify({ providerKey: { secret, label: 'x' } })).not.toContain(PLAINTEXT);
  });

  it('redacts util.inspect and console-style formatting', () => {
    expect(inspect(secret)).toBe(REDACTED);
    expect(inspect({ secret }, { depth: 5 })).not.toContain(PLAINTEXT);
  });

  it('redacts through pino', async () => {
    const lines: string[] = [];
    const logger = createLogger({
      level: 'info',
      stream: { write: (line: string) => void lines.push(line) },
    });
    logger.info({ secret, nested: { secret } }, `interpolated ${String(secret)}`);
    const output = lines.join('\n');
    expect(output).not.toContain(PLAINTEXT);
    expect(output).toContain(REDACTED);
  });

  it('does not leak through object spread or Object.values', () => {
    const spread = { ...secret };
    expect(JSON.stringify(spread)).not.toContain(PLAINTEXT);
    expect(JSON.stringify(Object.values(secret))).not.toContain(PLAINTEXT);
    expect(JSON.stringify(Object.entries(secret))).not.toContain(PLAINTEXT);
  });

  it('keeps the label visible, because a label is safe and useful', () => {
    expect(secret.label).toBe('openai-chat');
    expect(JSON.stringify({ label: secret.label })).toContain('openai-chat');
  });

  it('exposes length and the trailing characters without the rest', () => {
    expect(secret.length).toBe(PLAINTEXT.length);
    expect(secret.last(4)).toBe(PLAINTEXT.slice(-4));
    expect(secret.last(4)).not.toContain('sk-');
  });

  it('compares without short-circuiting on content', () => {
    expect(secret.equals(PLAINTEXT)).toBe(true);
    expect(secret.equals(new Secret(PLAINTEXT))).toBe(true);
    expect(secret.equals('sk-super-secret-value-012345678X')).toBe(false);
    expect(secret.equals('short')).toBe(false);
  });

  it('is recognisable at a type level', () => {
    expect(isSecret(secret)).toBe(true);
    expect(isSecret(PLAINTEXT)).toBe(false);
  });
});
