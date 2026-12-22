/**
 * BullMQ access.
 *
 * The queue list is fixed by docs/04-data-model.md § Redis keys, so `enqueue` only accepts a
 * name from that tuple; new background work becomes a new *job name* on an existing queue
 * (the way `dek.rewrap` rides on `reconcile`).
 *
 * Every payload carries `accountId`, stamped from the tenant context at enqueue time, so a
 * job cannot be created without a tenant unless the caller is inside runAsSystem(). The
 * worker re-enters that context on the other side.
 */
import { getTenantContext, requireAccountId } from '@chatninja/db';
import {
  env,
  JOB_PAYLOAD_SCHEMAS,
  type JobName,
  type JobPayload,
  type QueueName,
  QUEUE_NAMES,
} from '@chatninja/shared';
import { Queue, type JobsOptions } from 'bullmq';
import { Redis } from 'ioredis';

let connection: Redis | undefined;

/** BullMQ requires `maxRetriesPerRequest: null` on its connection. */
export function redis(): Redis {
  connection ??= new Redis(env().REDIS_URL, { maxRetriesPerRequest: null });
  return connection;
}

const queues = new Map<QueueName, Queue>();

/**
 * BullMQ duplicates and may block a connection (it SUBSCRIBEs). Crawl state uses
 * `redis()` for SADD/GET; sharing that instance with a Worker makes SCARD return
 * 0 and I1 complete after the first page.
 */
export function bullmqConnection(): Redis {
  return redis().duplicate();
}

export function getQueue(name: QueueName): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, {
      connection: bullmqConnection(),
      // Hash-tagged so a future Redis Cluster keeps one queue's keys on one slot;
      // REDIS_PREFIX also namespaces dev from test.
      prefix: env().REDIS_PREFIX,
      defaultJobOptions: {
        // docs/05 § Pipeline: 3 retries, exponential.
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 5000 },
      },
    });
    queues.set(name, queue);
  }
  return queue;
}

/** Which queue a job name runs on. Keeps the docs/04 queue list authoritative. */
const JOB_QUEUES: Record<JobName, QueueName> = {
  'dek.rewrap': 'reconcile',
  // docs/05 § Pipeline: each stage is its own queue so a slow crawl cannot starve embedding,
  // and so a per-queue concurrency can be tuned independently.
  'source.ingest': 'crawl',
  'crawl.page': 'crawl',
  'parse.source': 'parse',
  'embed.document': 'embed',
  'purge.source': 'purge',
  'notify.handoff': 'notify',
};

export async function enqueue<N extends JobName>(
  jobName: N,
  data: Omit<JobPayload<N>, 'accountId'> & { accountId?: string },
  options?: JobsOptions,
): Promise<string> {
  const context = getTenantContext();
  const accountId =
    data.accountId ??
    (context?.system === true ? context.accountId : requireAccountId(`enqueue(${jobName})`));

  const payload = JOB_PAYLOAD_SCHEMAS[jobName].parse({
    ...data,
    accountId,
    requestId: data.requestId ?? context?.requestId,
  });

  const job = await getQueue(JOB_QUEUES[jobName]).add(jobName, payload, options);
  return job.id ?? '';
}

/** Queue depth per queue, for the docs/03 § Observability metric and alert. */
export async function queueDepths(): Promise<Record<QueueName, number>> {
  const entries = await Promise.all(
    QUEUE_NAMES.map(async (name) => {
      const counts = await getQueue(name).getJobCounts('waiting', 'active', 'delayed', 'failed');
      const total = Object.values(counts).reduce((sum, n) => sum + (n ?? 0), 0);
      return [name, total] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<QueueName, number>;
}

export async function closeQueues(): Promise<void> {
  await Promise.all([...queues.values()].map((queue) => queue.close()));
  queues.clear();
  await connection?.quit();
  connection = undefined;
}

export { JOB_QUEUES };
