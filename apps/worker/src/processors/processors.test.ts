/**
 * docs/04-data-model.md § Redis keys fixes the queue list; this asserts the registry cannot
 * drift from it, and that WORKER_QUEUES fails loudly on a typo rather than silently
 * consuming nothing.
 */
import { QUEUE_NAMES } from '@chatninja/shared';
import type { Job } from 'bullmq';
import { describe, expect, it } from 'vitest';

import { PROCESSORS, resolveQueues } from './index';

describe('processor registry', () => {
  it('covers exactly the nine queues docs/04 defines', () => {
    expect(Object.keys(PROCESSORS).sort()).toEqual([...QUEUE_NAMES].sort());
  });

  it('rejects a malformed source.ingest job rather than returning the E1 placeholder', async () => {
    await expect(
      PROCESSORS.crawl.handler({
        id: '1',
        name: 'source.ingest',
        queueName: 'crawl',
        data: {},
      } as Job),
    ).rejects.toThrow(/invalid payload/);
  });

  it('rejects a malformed parse.source job rather than returning the E1 placeholder', async () => {
    await expect(
      PROCESSORS.parse.handler({
        id: '1',
        name: 'parse.source',
        queueName: 'parse',
        data: {},
      } as Job),
    ).rejects.toThrow(/invalid payload/);
  });

  it('names an owning epic for every queue', () => {
    for (const [name, definition] of Object.entries(PROCESSORS)) {
      expect(definition.owner, `${name} must name the epic that implements it`).toMatch(/E\d+/);
      expect(definition.concurrency).toBeGreaterThan(0);
    }
  });
});

describe('resolveQueues', () => {
  it('expands "all"', () => {
    expect(resolveQueues('all')).toEqual([...QUEUE_NAMES]);
  });

  it('accepts a subset, so one image can be split per queue in production', () => {
    expect(resolveQueues('crawl,embed')).toEqual(['crawl', 'embed']);
    expect(resolveQueues(' crawl , embed ')).toEqual(['crawl', 'embed']);
  });

  it('rejects a queue that does not exist, naming the valid ones', () => {
    expect(() => resolveQueues('crawl,crwal')).toThrow(/crwal/);
    expect(() => resolveQueues('crawl,crwal')).toThrow(/docs\/04/);
  });
});
