/**
 * A string that refuses to be printed.
 *
 * docs/16-security-abuse-privacy.md § Secrets requires that key material never reaches a
 * log or an API response. Redaction patterns catch a secret *after* someone decides to log
 * it; this type makes the default safe instead, so S1 stops being "we hope nobody logs the
 * key" and becomes a property of the type.
 *
 * Every route out of the value — `toString`, template interpolation, `JSON.stringify`,
 * `util.inspect`, `console.log`, pino — yields `[redacted]`. The plaintext is reachable
 * only through `.reveal()`, which reads as the deliberate act it is at a call site.
 */
import { inspect } from 'node:util';

import { REDACTED } from '@chatninja/shared';

/**
 * The plaintext lives in a module-private WeakMap keyed by the instance, not as a property on
 * it — not even a symbol-keyed one. `Object.getOwnPropertySymbols(secret)` enumerates symbol
 * keys, and `util.inspect(secret, { customInspect: false, showHidden: true })` prints them, so
 * a symbol property is hidden from ordinary code but not from a determined serializer or a
 * debug formatter. A WeakMap is reachable only from this module.
 */
const PLAINTEXT = new WeakMap<Secret, string>();

/** The most of a secret that may ever be displayed (docs/07 stores `last4`). */
const MAX_REVEALED_SUFFIX = 8;

export class Secret {
  /** A short label for diagnostics: safe to log, identifies which secret this is. */
  readonly label: string;

  constructor(value: string, label = 'secret') {
    PLAINTEXT.set(this, value);
    this.label = label;
  }

  /** The only way to the plaintext. Keep the result in the narrowest scope possible. */
  reveal(): string {
    return PLAINTEXT.get(this) ?? '';
  }

  /** Length of the underlying value, for validation without exposure. */
  get length(): number {
    return this.reveal().length;
  }

  /**
   * The last n characters — the only fragment docs/07 permits displaying.
   *
   * Clamped, because an unbounded `slice(-n)` is not a safe fragment at all:
   * `last(secret.length)` returns the whole key, and `last(-1)` is `slice(1)`, the key minus
   * one character. A caller passing a request parameter here would have turned the one
   * sanctioned disclosure into a full reveal.
   */
  last(n: number): string {
    const bounded = Math.min(Math.max(Math.floor(n), 0), MAX_REVEALED_SUFFIX);
    return bounded === 0 ? '' : this.reveal().slice(-bounded);
  }

  /** Constant-time-ish equality, so a comparison cannot be turned into an oracle. */
  equals(other: Secret | string): boolean {
    const a = this.reveal();
    const b = typeof other === 'string' ? other : other.reveal();
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  toString(): string {
    return REDACTED;
  }

  toJSON(): string {
    return REDACTED;
  }

  [Symbol.toPrimitive](): string {
    return REDACTED;
  }

  [inspect.custom](): string {
    return REDACTED;
  }
}

export function isSecret(value: unknown): value is Secret {
  return value instanceof Secret;
}
