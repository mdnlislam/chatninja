import { describe, expect, it } from 'vitest';

import type { TranscriptEvent } from './api';
import { mergeEvents, type Turn } from './transcript';

const event = (seq: number, over: Partial<TranscriptEvent> = {}): TranscriptEvent => ({
  id: `m${String(seq)}`,
  seq,
  from: 'agent',
  text: `text ${String(seq)}`,
  clientMsgId: null,
  citations: [],
  feedback: null,
  ...over,
});

const local = (over: Partial<Turn>): Turn => ({
  id: 'local',
  from: 'visitor',
  text: 'hello',
  citations: [],
  messageId: null,
  clientMsgId: 'c1',
  seq: null,
  feedback: null,
  streaming: false,
  failed: false,
  ...over,
});

describe('mergeEvents', () => {
  it('matches the visitor’s own message instead of drawing it twice', () => {
    const merged = mergeEvents(
      [local({ failed: true })],
      [event(1, { from: 'visitor', clientMsgId: 'c1' })],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ id: 'local', seq: 1, failed: false });
  });

  it('matches a streamed answer by its message id', () => {
    const answer = local({ id: 'a', from: 'ai', clientMsgId: null, messageId: 'm2' });
    expect(mergeEvents([answer], [event(2, { from: 'ai' })])).toHaveLength(1);
  });

  it('is unchanged by the same delta delivered twice', () => {
    const once = mergeEvents([], [event(1), event(2)]);
    expect(mergeEvents(once, [event(1), event(2)])).toEqual(once);
  });

  it('orders by seq and keeps an unsent message last', () => {
    const merged = mergeEvents(
      [local({}), local({ id: 'x', seq: 3, messageId: 'm3' })],
      [event(2)],
    );
    expect(merged.map((turn) => turn.seq)).toEqual([2, 3, null]);
  });
});
