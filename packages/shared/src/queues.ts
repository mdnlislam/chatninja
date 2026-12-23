/**
 * The queue list is fixed by docs/04-data-model.md § Redis keys. Nothing outside
 * this tuple may be created — a new background concern becomes a new *job name*
 * on an existing queue (as `dek.rewrap` does on `reconcile`).
 */
import { z } from 'zod';

export const QUEUE_NAMES = ['notify', 'reconcile'] as const;

export type QueueName = (typeof QUEUE_NAMES)[number];

export function isQueueName(value: unknown): value is QueueName {
  return typeof value === 'string' && (QUEUE_NAMES as readonly string[]).includes(value);
}

/**
 * Every job payload carries the tenant it belongs to, so `enqueue()` can stamp it
 * from the request context and the worker can re-enter that context on the other side.
 * A job without an accountId is rejected at enqueue time and again at consume time.
 */
export const baseJobPayload = z.object({
  accountId: z.string().min(1),
  requestId: z.string().min(1).optional(),
});

export type BaseJobPayload = z.infer<typeof baseJobPayload>;

/** Re-wrap every account DEK under a new MASTER_KEY. docs/07 § Key vault (rotation). */
export const rewrapJobPayload = baseJobPayload.extend({
  toMasterKeyId: z.string().min(1),
  fromMasterKeyId: z.string().min(1).optional(),
  batchSize: z.number().int().min(1).max(1000).default(200),
  cursorAccountId: z.string().min(1).optional(),
});

/**
 * "Nobody has replied yet" email (docs/12 § Notifications). Enqueued with a delay when a
 * visitor starts waiting; `seq` is the message that started the wait, and the job is a no-op
 * unless the conversation is still waiting on that same message.
 */
export const notifyUnansweredPayload = baseJobPayload.extend({
  conversationId: z.string().min(1),
  botId: z.string().min(1),
  seq: z.number().int().min(1),
});

/** Job names, grouped by the queue they run on. */
export const JOB_NAMES = {
  reconcile: { rewrapDeks: 'dek.rewrap' },
  notify: { unanswered: 'notify.unanswered' },
} as const;

export const JOB_PAYLOAD_SCHEMAS = {
  'dek.rewrap': rewrapJobPayload,
  'notify.unanswered': notifyUnansweredPayload,
} as const;

export type JobName = keyof typeof JOB_PAYLOAD_SCHEMAS;
export type JobPayload<N extends JobName> = z.infer<(typeof JOB_PAYLOAD_SCHEMAS)[N]>;
