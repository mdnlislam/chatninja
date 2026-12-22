/**
 * Unit coverage for the one piece of the embedding stage that has no dependencies and the
 * largest blast radius: an off-by-one here silently drops chunks from the index.
 */
import { describe, expect, it } from 'vitest';

import { EMBED_BATCH_SIZE, intoBatches } from './batches';

const range = (n: number): number[] => Array.from({ length: n }, (_, index) => index);

describe('intoBatches', () => {
  it('batches at 100 by default, the size docs/05 § Embedding fixes', () => {
    expect(EMBED_BATCH_SIZE).toBe(100);
    expect(intoBatches(range(250)).map((batch) => batch.length)).toEqual([100, 100, 50]);
  });

  it('returns nothing for an empty input rather than one empty batch', () => {
    // A document that chunked to nothing must produce zero provider calls, not one call
    // with an empty `input` array, which OpenAI rejects as a bad request.
    expect(intoBatches([])).toEqual([]);
  });

  it('returns exactly one batch for exactly 100 items', () => {
    const batches = intoBatches(range(100));
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(100);
  });

  it('puts the 101st item alone in a second batch', () => {
    const batches = intoBatches(range(101));
    expect(batches.map((batch) => batch.length)).toEqual([100, 1]);
    expect(batches[1]).toEqual([100]);
  });

  it('preserves order across the split, so vectors pair back up positionally', () => {
    const items = range(207);
    expect(intoBatches(items).flat()).toEqual(items);
  });

  it('handles a single item', () => {
    expect(intoBatches(['only'])).toEqual([['only']]);
  });

  it('honours an explicit size', () => {
    expect(intoBatches(range(5), 2)).toEqual([[0, 1], [2, 3], [4]]);
  });

  it('copies rather than aliasing the input', () => {
    const items = [{ id: 1 }];
    const [batch] = intoBatches(items);
    expect(batch).not.toBe(items);
    expect(batch?.[0]).toBe(items[0]);
  });

  it('rejects a size that would loop forever or lose items', () => {
    expect(() => intoBatches(range(3), 0)).toThrow(RangeError);
    expect(() => intoBatches(range(3), -1)).toThrow(RangeError);
    expect(() => intoBatches(range(3), 1.5)).toThrow(RangeError);
  });
});
