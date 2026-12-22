import { afterEach, describe, expect, it, vi } from 'vitest';

import { MemoryRedis } from './memoryRedis';

afterEach(() => {
  vi.useRealTimers();
});

describe('MemoryRedis', () => {
  it('counts within a window and starts again after it', async () => {
    vi.useFakeTimers();
    const client = new MemoryRedis();
    expect(await client.incr('k')).toBe(1);
    await client.expire('k', 60);
    expect(await client.incr('k')).toBe(2);
    expect(await client.ttl('k')).toBe(60);

    vi.advanceTimersByTime(60_000);
    expect(await client.get('k')).toBeNull();
    expect(await client.incr('k')).toBe(1);
  });

  it('expires a value set with EX', async () => {
    vi.useFakeTimers();
    const client = new MemoryRedis();
    await client.set('k', 'v', 'EX', 5);
    expect(await client.get('k')).toBe('v');
    vi.advanceTimersByTime(5000);
    expect(await client.ttl('k')).toBe(-2);
  });
});
