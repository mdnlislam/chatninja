/**
 * In-process BullMQ workers for the I1–I7 harness. Lives here so the Worker type
 * resolves against the worker package, not the tests tsconfig.
 *
 * Test hooks are re-exported from this file so the suite cannot import a second copy
 * of the crawl/embed modules (Vitest `.js` vs extensionless specifiers used to).
 */
import '../polyfill';

import { bullmqConnection } from '@chatninja/core';
import { env } from '@chatninja/shared';
import { Worker } from 'bullmq';

import { PROCESSORS } from '../processors';
import { closeFetchers, setDomainVerifier, setFetchers } from '../processors/crawl';
import { createFetchers, DomainLimiter } from '../processors/crawl/fetcher';
import { setEmbeddingGateway } from '../processors/embed';

import { installStorage } from './storage';

export {
  closeFetchers,
  createFetchers,
  DomainLimiter,
  installStorage,
  setDomainVerifier,
  setEmbeddingGateway,
  setFetchers,
};

export interface CloseableWorker {
  close: () => Promise<void>;
}

export function startIngestWorkers(): CloseableWorker[] {
  const prefix = env().REDIS_PREFIX;
  return (['crawl', 'parse', 'embed', 'purge'] as const).map((name) => {
    const definition = PROCESSORS[name];
    const worker = new Worker(name, definition.handler, {
      connection: bullmqConnection(),
      prefix,
      concurrency: 8,
    });
    return { close: () => worker.close() };
  });
}

export async function stopWorkers(workers: CloseableWorker[]): Promise<void> {
  await Promise.all(workers.map((worker) => worker.close()));
}
