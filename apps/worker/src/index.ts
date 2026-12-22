import './polyfill';
import './env';

/**
 * Worker entrypoint. One BullMQ Worker per queue this process is configured to consume.
 *
 * docs/03-architecture-deploy.md § Services: workers run as Node processes in Docker on the
 * worker node. WORKER_QUEUES lets one image serve every queue in development and be split
 * per-queue in production without a second image.
 */
import { bullmqConnection } from '@chatninja/core';
import { connect } from '@chatninja/db';
import { env, logger } from '@chatninja/shared';
import { Worker } from 'bullmq';

import { startHealthServer } from './health.js';
import { installSignalHandlers } from './lib/shutdown.js';
import { installStorage } from './lib/storage.js';
import { closeFetchers } from './processors/crawl/index.js';
import { PROCESSORS, resolveQueues } from './processors/index.js';

async function main(): Promise<void> {
  await connect();
  installStorage();

  const queues = resolveQueues(env().WORKER_QUEUES);
  const workers = queues.map((name) => {
    const definition = PROCESSORS[name];
    return new Worker(name, definition.handler, {
      connection: bullmqConnection(),
      prefix: env().REDIS_PREFIX,
      concurrency: Math.min(definition.concurrency, env().WORKER_CONCURRENCY),
    });
  });

  for (const worker of workers) {
    worker.on('failed', (job, error) => {
      logger().error({ queue: worker.name, jobId: job?.id, err: error }, 'job failed');
    });
    worker.on('error', (error) => {
      logger().error({ queue: worker.name, err: error }, 'worker error');
    });
  }

  const health = startHealthServer(workers);
  installSignalHandlers({
    workers,
    closeHealthServer: health.close,
    afterClose: closeFetchers,
  });

  logger().info({ queues, concurrency: env().WORKER_CONCURRENCY }, 'worker started');
}

await main();
