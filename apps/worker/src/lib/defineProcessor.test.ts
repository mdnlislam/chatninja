/**
 * docs/16 § Tenancy (job context) and docs/05 § Pipeline (retries).
 * A payload without accountId must be rejected at consume time as well as at enqueue time:
 * the queue is durable, so a job written by an older build survives the deploy that fixed it.
 */
import { getTenantContext } from '@chatninja/db';
import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import { defineProcessor } from './defineProcessor';

const fakeJob = (data: unknown): Job =>
  ({ id: '1', name: 'dek.rewrap', queueName: 'reconcile', data }) as Job;

describe('defineProcessor', () => {
  it("runs the handler inside the job's tenant context", async () => {
    const seen: string[] = [];
    const processor = defineProcessor('dek.rewrap', () => {
      seen.push(getTenantContext()?.accountId ?? 'none');
      return Promise.resolve('ok');
    });

    await processor(fakeJob({ accountId: 'acc-1', toMasterKeyId: 'm1' }));
    expect(seen).toEqual(['acc-1']);
  });

  it('rejects a payload with no accountId', async () => {
    const handler = vi.fn();
    const processor = defineProcessor('dek.rewrap', handler);

    await expect(processor(fakeJob({ toMasterKeyId: 'm1' }))).rejects.toThrow(/invalid payload/);
    expect(handler).not.toHaveBeenCalled();
  });

  it('rejects a malformed payload rather than retrying it three times', async () => {
    const processor = defineProcessor('dek.rewrap', () => Promise.resolve());
    await expect(processor(fakeJob({ accountId: 'a', batchSize: 'lots' }))).rejects.toThrow(
      /invalid payload/,
    );
  });

  it('applies the schema default for batchSize', async () => {
    let batchSize = 0;
    const processor = defineProcessor('dek.rewrap', ({ data }) => {
      batchSize = data.batchSize;
      return Promise.resolve();
    });

    await processor(fakeJob({ accountId: 'a', toMasterKeyId: 'm1' }));
    expect(batchSize).toBe(200);
  });

  it('propagates a handler error so BullMQ can retry', async () => {
    const processor = defineProcessor('dek.rewrap', () => Promise.reject(new Error('boom')));
    await expect(processor(fakeJob({ accountId: 'a', toMasterKeyId: 'm1' }))).rejects.toThrow(
      'boom',
    );
  });

  it('leaves no tenant context behind after the job finishes', async () => {
    const processor = defineProcessor('dek.rewrap', () => Promise.resolve());
    await processor(fakeJob({ accountId: 'a', toMasterKeyId: 'm1' }));
    expect(getTenantContext()).toBeUndefined();
  });
});
