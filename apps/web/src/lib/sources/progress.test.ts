/**
 * The SSE contract: only changes are sent, a heartbeat every 15 s of silence, and the stream
 * closes the moment ingestion reaches a terminal status.
 *
 * The clock and the sleep are injected, so this runs in microseconds with no fake timers and
 * no flake — which is the reason progressStream takes them as parameters at all.
 */
import { describe, expect, it } from 'vitest';

import {
  progressStream,
  SSE_HEARTBEAT,
  type ProgressSnapshot,
  type ProgressStreamOptions,
} from './progress';

function snapshot(overrides: Partial<ProgressSnapshot> = {}): ProgressSnapshot {
  return {
    status: 'crawling',
    pages: 0,
    pagesTotal: 0,
    characters: 0,
    chunks: 0,
    error: null,
    updatedAt: null,
    ...overrides,
  };
}

/** Drives the generator over a scripted sequence of reads against a controllable clock. */
function harness(
  reads: readonly (ProgressSnapshot | null)[],
  options: Partial<ProgressStreamOptions> = {},
): AsyncGenerator<string> {
  let time = 0;
  let index = 0;
  return progressStream({
    read: () => {
      const value = reads[Math.min(index, reads.length - 1)] ?? null;
      index += 1;
      return Promise.resolve(value);
    },
    sleep: (ms) => {
      time += ms;
      return Promise.resolve();
    },
    now: () => time,
    ...options,
  });
}

async function take(stream: AsyncGenerator<string>, count: number): Promise<string[]> {
  const frames: string[] = [];
  for await (const frame of stream) {
    frames.push(frame);
    if (frames.length >= count) break;
  }
  return frames;
}

const eventName = (frame: string): string => frame.split('\n', 1)[0] ?? '';
const payload = (frame: string): Record<string, unknown> =>
  JSON.parse(frame.split('data: ')[1] ?? '{}') as Record<string, unknown>;

describe('progressStream', () => {
  it('emits the current state immediately, before anything has changed', async () => {
    const frames = await take(harness([snapshot({ pages: 3 })]), 1);
    expect(eventName(frames[0] ?? '')).toBe('event: progress');
    expect(payload(frames[0] ?? '')).toMatchObject({ status: 'crawling', pages: 3 });
  });

  it('sends nothing while the counters are unchanged', async () => {
    const steady = snapshot({ pages: 3 });
    const frames = await take(harness([steady, steady, steady, snapshot({ pages: 4 })]), 2);
    expect(frames).toHaveLength(2);
    expect(payload(frames[1] ?? '')).toMatchObject({ pages: 4 });
  });

  it('heartbeats after 15 s of silence so an idle-timeout proxy sees traffic', async () => {
    const steady = snapshot({ pages: 3 });
    const frames = await take(harness([steady]), 2);
    expect(frames[1]).toBe(SSE_HEARTBEAT);
  });

  it('closes with `done` when the source reaches ready', async () => {
    const frames = await take(harness([snapshot({ status: 'ready', pages: 9, chunks: 40 })]), 5);
    expect(frames).toHaveLength(1);
    expect(eventName(frames[0] ?? '')).toBe('event: done');
    expect(payload(frames[0] ?? '')).toMatchObject({ status: 'ready', chunks: 40 });
  });

  it('closes with `done` when the source errors, carrying the message', async () => {
    const frames = await take(
      harness([
        snapshot({ status: 'crawling' }),
        snapshot({ status: 'error', error: 'no text layer' }),
      ]),
      5,
    );
    expect(eventName(frames[1] ?? '')).toBe('event: done');
    expect(payload(frames[1] ?? '')).toMatchObject({ status: 'error', error: 'no text layer' });
  });

  it('ends cleanly when the source is deleted mid-stream', async () => {
    const frames = await take(harness([snapshot(), null]), 5);
    expect(frames).toHaveLength(2);
    expect(payload(frames[1] ?? '')).toEqual({ status: 'deleted' });
  });

  it('does not close on `paused`: a fair-use pause is still a live source', async () => {
    const frames = await take(harness([snapshot({ status: 'paused' })]), 2);
    expect(frames[1]).toBe(SSE_HEARTBEAT);
  });

  it('ages out rather than polling forever, leaving the client to reconnect', async () => {
    const frames = await take(harness([snapshot()], { maxDurationMs: 5_000 }), 5);
    expect(frames).toHaveLength(2);
    expect(eventName(frames[1] ?? '')).toBe('event: timeout');
  });

  it('yields nothing once the client has disconnected', async () => {
    const controller = new AbortController();
    controller.abort();
    const frames = await take(harness([snapshot()], { signal: controller.signal }), 5);
    expect(frames).toEqual([]);
  });
});
