/**
 * The processor registry.
 *
 * Typed as `Record<QueueName, ...>` over the tuple docs/04 fixes, so a queue with no
 * processor is a compile error — the registry cannot drift from the documented queue list,
 * and a future epic cannot quietly add a tenth queue.
 *
 * E3 ships `crawl`, `parse`, `embed` and `purge.source`; E5 adds `notify.handoff`. E1 still
 * owns `dek.rewrap` on `reconcile`. The remaining queues are logged no-ops whose owning
 * epics are named below, so an accidentally enqueued job is visible rather than silently
 * dropped.
 */
import { logger, QUEUE_NAMES, type QueueName } from '@chatninja/shared';
import type { Job } from 'bullmq';

import { CRAWL_PROCESSORS } from './crawl';
import { embedDocumentProcessor } from './embed';
import { notifyHandoffProcessor } from './notify';
import { notifyUnansweredProcessor } from './notify/unanswered';
import { parseSourceProcessor } from './parse';
import { purgeSourceProcessor } from './purge';
import { rewrapProcessor } from './reconcile/rewrap';

export interface ProcessorDefinition {
  concurrency: number;
  /** The epic that implements this queue, for the placeholder message. */
  owner: string;
  handler: (job: Job) => Promise<unknown>;
}

function placeholder(owner: string): ProcessorDefinition['handler'] {
  return (job: Job) => {
    logger().warn(
      { queue: job.queueName, job: job.name, jobId: job.id },
      `No processor yet for this queue; ${owner} implements it`,
    );
    return Promise.resolve({ skipped: true, owner });
  };
}

/** Dispatch on `job.name` so one queue can host several jobs (crawl has two). */
function byJobName(
  handlers: Record<string, ProcessorDefinition['handler']>,
  owner: string,
): ProcessorDefinition['handler'] {
  return (job: Job) => {
    const handler = handlers[job.name];
    if (!handler) return placeholder(owner)(job);
    return handler(job);
  };
}

export const PROCESSORS: Record<QueueName, ProcessorDefinition> = {
  crawl: {
    concurrency: 4,
    owner: 'E3 (docs/05 § Website crawler)',
    handler: byJobName({ ...CRAWL_PROCESSORS }, 'E3'),
  },
  parse: {
    concurrency: 4,
    owner: 'E3 (docs/05 § File parsing)',
    handler: byJobName({ 'parse.source': parseSourceProcessor }, 'E3'),
  },
  embed: {
    concurrency: 2,
    owner: 'E3 (docs/05 § Embedding)',
    handler: byJobName({ 'embed.document': embedDocumentProcessor }, 'E3'),
  },
  notify: {
    concurrency: 8,
    owner: 'E5 (docs/10 § Behavior) and E11 (docs/12 § Notifications)',
    handler: byJobName(
      {
        'notify.handoff': notifyHandoffProcessor,
        'notify.unanswered': notifyUnansweredProcessor,
      },
      'E11',
    ),
  },
  purge: {
    concurrency: 1,
    owner: 'E3 (docs/05 I6) and E8 (docs/16 § Privacy)',
    handler: byJobName({ 'purge.source': purgeSourceProcessor }, 'E8'),
  },
  reconcile: {
    concurrency: 1,
    owner: 'E1 (dek.rewrap) and E3 (Qdrant reconciliation)',
    handler: async (job: Job) => {
      if (job.name === 'dek.rewrap') return rewrapProcessor(job);
      return placeholder('E3 (docs/04 § Qdrant reconciliation)')(job);
    },
  },
  export: { concurrency: 2, owner: 'E6 (docs/09 § Conversations)', handler: placeholder('E6') },
  import: { concurrency: 2, owner: 'E13 (docs/13 § Importers)', handler: placeholder('E13') },
  webhook: { concurrency: 8, owner: 'E7 (docs/11 § Purchase)', handler: placeholder('E7') },
};

/** Which queues this process should consume, from WORKER_QUEUES. */
export function resolveQueues(spec: string): QueueName[] {
  if (spec.trim() === 'all') return [...QUEUE_NAMES];
  const requested = spec.split(',').map((name) => name.trim());
  const unknown = requested.filter((name) => !(QUEUE_NAMES as readonly string[]).includes(name));
  if (unknown.length > 0) {
    throw new Error(
      `WORKER_QUEUES names queues that do not exist: ${unknown.join(', ')}. ` +
        `Valid queues (docs/04 § Redis keys): ${QUEUE_NAMES.join(', ')}`,
    );
  }
  return requested as QueueName[];
}
