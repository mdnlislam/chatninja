/**
 * The registry cannot drift from the queue list, and WORKER_QUEUES fails loudly on a typo
 * rather than silently consuming nothing.
 */
import { QUEUE_NAMES } from '@chatninja/shared';
import type { Job } from 'bullmq';
import { describe, expect, it } from 'vitest';

import { PROCESSORS, resolveQueues } from './index';

describe('processor registry', () => {
  it('covers exactly the declared queues', () => {
    expect(Object.keys(PROCESSORS).sort()).toEqual([...QUEUE_NAMES].sort());
  });

  it('rejects a malformed notify.unanswered job', async () => {
    await expect(
      PROCESSORS.notify.handler({
        id: '1',
        name: 'notify.unanswered',
        queueName: 'notify',
        data: {},
      } as Job),
    ).rejects.toThrow(/invalid payload/);
  });
});

describe('resolveQueues', () => {
  it('expands "all"', () => {
    expect(resolveQueues('all')).toEqual([...QUEUE_NAMES]);
  });

  it('accepts a subset', () => {
    expect(resolveQueues(' notify , reconcile ')).toEqual(['notify', 'reconcile']);
  });

  it('rejects a queue that does not exist, naming the valid ones', () => {
    expect(() => resolveQueues('notify,notfy')).toThrow(/notfy/);
    expect(() => resolveQueues('notify,notfy')).toThrow(/reconcile/);
  });
});
