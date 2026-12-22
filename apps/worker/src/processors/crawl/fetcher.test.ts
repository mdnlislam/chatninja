/**
 * docs/05-ingestion.md § Website crawler: "Concurrency 4 per domain, 1 req/s politeness".
 *
 * Both halves are asserted because they are different constraints: concurrency bounds how
 * much of a site's capacity we hold at once, the interval bounds how fast we consume it. A
 * limiter that honours only the first still fires every request in the same millisecond.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DomainLimiter,
  FETCH_TIMEOUT_MS,
  MIN_REQUEST_INTERVAL_MS,
  PER_DOMAIN_CONCURRENCY,
} from './fetcher';

afterEach(() => {
  vi.useRealTimers();
});

/** Records when each task ran, relative to the start, on a timeline the test controls. */
async function timeline(
  limiter: DomainLimiter,
  keys: readonly string[],
  advanceMs = 10_000,
): Promise<number[]> {
  const startedAt: number[] = [];
  const t0 = Date.now();
  const all = Promise.all(
    keys.map((key) =>
      limiter.run(key, () => {
        startedAt.push(Date.now() - t0);
        return Promise.resolve();
      }),
    ),
  );
  await vi.advanceTimersByTimeAsync(advanceMs);
  await all;
  return startedAt;
}

describe('DomainLimiter', () => {
  it('spaces requests to one domain by the politeness interval', async () => {
    vi.useFakeTimers();
    const limiter = new DomainLimiter(4, 1000);
    expect(await timeline(limiter, ['example.com', 'example.com', 'example.com'])).toEqual([
      0, 1000, 2000,
    ]);
  });

  it('keeps separate domains independent', async () => {
    vi.useFakeTimers();
    const limiter = new DomainLimiter(4, 1000);
    expect(await timeline(limiter, ['a.test', 'b.test'])).toEqual([0, 0]);
  });

  it('never runs more than the configured concurrency at once', async () => {
    const limiter = new DomainLimiter(2, 0);
    let active = 0;
    let peak = 0;

    await Promise.all(
      Array.from({ length: 8 }, () =>
        limiter.run('example.com', async () => {
          active += 1;
          peak = Math.max(peak, active);
          await Promise.resolve();
          active -= 1;
        }),
      ),
    );

    expect(peak).toBe(2);
  });

  it('releases its slot when a task throws', async () => {
    const limiter = new DomainLimiter(1, 0);
    await expect(
      limiter.run('example.com', () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    await expect(limiter.run('example.com', () => Promise.resolve('ok'))).resolves.toBe('ok');
  });

  it("honours a site's longer Crawl-delay but never a shorter one", async () => {
    vi.useFakeTimers();
    const limiter = new DomainLimiter(4, 1000);

    limiter.setMinInterval('example.com', 5000);
    expect(await timeline(limiter, ['example.com'], 5000)).toEqual([5000]);

    // A shorter delay than our own floor is ignored, so the next request is still 1 s later.
    limiter.setMinInterval('example.com', 10);
    expect(await timeline(limiter, ['example.com'], 2000)).toEqual([1000]);
  });
});

describe('crawler constants', () => {
  it('match the values docs/05 fixes', () => {
    expect(FETCH_TIMEOUT_MS).toBe(15_000);
    expect(PER_DOMAIN_CONCURRENCY).toBe(4);
    expect(MIN_REQUEST_INTERVAL_MS).toBe(1_000);
  });
});
