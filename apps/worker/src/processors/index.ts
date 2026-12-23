/**
 * The processor registry, typed over the queue list so a queue with no processor is a compile
 * error. `notify` sends the "nobody has replied" email; `reconcile` re-wraps encryption keys.
 */
import { logger, QUEUE_NAMES, type QueueName } from '@chatninja/shared';
import type { Job } from 'bullmq';

import { notifyUnansweredProcessor } from './notify/unanswered';
import { rewrapProcessor } from './reconcile/rewrap';

export interface ProcessorDefinition {
  concurrency: number;
  handler: (job: Job) => Promise<unknown>;
}

/** Dispatch on `job.name`. An unknown job is logged, so it is visible rather than dropped. */
function byJobName(
  handlers: Record<string, ProcessorDefinition['handler']>,
): ProcessorDefinition['handler'] {
  return (job: Job) => {
    const handler = handlers[job.name];
    if (handler) return handler(job);
    logger().warn({ queue: job.queueName, job: job.name, jobId: job.id }, 'unknown job skipped');
    return Promise.resolve({ skipped: true });
  };
}

export const PROCESSORS: Record<QueueName, ProcessorDefinition> = {
  notify: {
    concurrency: 8,
    handler: byJobName({ 'notify.unanswered': notifyUnansweredProcessor }),
  },
  reconcile: { concurrency: 1, handler: byJobName({ 'dek.rewrap': rewrapProcessor }) },
};

/** Which queues this process should consume, from WORKER_QUEUES. */
export function resolveQueues(spec: string): QueueName[] {
  if (spec.trim() === 'all') return [...QUEUE_NAMES];
  const requested = spec.split(',').map((name) => name.trim());
  const unknown = requested.filter((name) => !(QUEUE_NAMES as readonly string[]).includes(name));
  if (unknown.length > 0) {
    throw new Error(
      `WORKER_QUEUES names queues that do not exist: ${unknown.join(', ')}. ` +
        `Valid queues: ${QUEUE_NAMES.join(', ')}`,
    );
  }
  return requested as QueueName[];
}
