/**
 * CLAUDE.md § Working protocol: "IDs are Mongo ObjectIds internally, exposed with
 * prefixes via a codec in packages/shared."
 */
import { randomBytes } from 'node:crypto';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { decodeId, encodeId, ID_PREFIXES, IdCodecError, isId } from './ids';

const hex24 = () => randomBytes(12).toString('hex');

describe('id codec', () => {
  it('round-trips every kind', () => {
    for (const kind of Object.keys(ID_PREFIXES) as (keyof typeof ID_PREFIXES)[]) {
      const hex = hex24();
      expect(decodeId(kind, encodeId(kind, hex))).toBe(hex);
    }
  });

  it('round-trips arbitrary ObjectId bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 12, maxLength: 12 }), (bytes) => {
        const hex = Buffer.from(bytes).toString('hex');
        expect(decodeId('bot', encodeId('bot', hex))).toBe(hex);
      }),
      { numRuns: 200 },
    );
  });

  it('emits the documented prefixes', () => {
    expect(encodeId('bot', hex24())).toMatch(/^bot_/);
    expect(encodeId('conversation', hex24())).toMatch(/^conv_/);
    expect(encodeId('message', hex24())).toMatch(/^msg_/);
    expect(encodeId('lead', hex24())).toMatch(/^lead_/);
    expect(encodeId('providerKey', hex24())).toMatch(/^key_/);
  });

  it('emits url-safe ids only', () => {
    for (let i = 0; i < 500; i++) expect(encodeId('bot', hex24())).toMatch(/^bot_[A-Za-z0-9_-]+$/);
  });

  it('accepts an ObjectId-like object', () => {
    const hex = hex24();
    expect(decodeId('bot', encodeId('bot', { toHexString: () => hex }))).toBe(hex);
  });

  it('refuses a prefix from another kind', () => {
    const asBot = encodeId('bot', hex24());
    expect(() => decodeId('conversation', asBot)).toThrow(IdCodecError);
    expect(isId('conversation', asBot)).toBe(false);
    expect(isId('bot', asBot)).toBe(true);
  });

  it('refuses malformed input', () => {
    expect(() => encodeId('bot', 'nope')).toThrow(IdCodecError);
    expect(() => encodeId('bot', 42)).toThrow(IdCodecError);
    expect(() => decodeId('bot', 'bot_short')).toThrow(IdCodecError);
    expect(isId('bot', 'bot_short')).toBe(false);
  });
});
