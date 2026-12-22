import { describe, expect, it } from 'vitest';

import { mergeMessages } from './transcript';
import type { TranscriptMessage } from './types';

const message = (id: string, seq: number): TranscriptMessage => ({
  id,
  seq,
  from: 'visitor',
  content: id,
  citations: [],
  feedback: null,
  model: null,
  cacheHit: false,
  latencyMs: null,
  createdAt: '2026-01-01T00:00:00.000Z',
});

describe('mergeMessages', () => {
  it('drops a message delivered twice and keeps seq order', () => {
    const merged = mergeMessages(
      [message('a', 1), message('c', 3)],
      [message('c', 3), message('b', 2)],
    );
    expect(merged.map((row) => row.id)).toEqual(['a', 'b', 'c']);
  });
});
