/**
 * The queue list is fixed by docs/04-data-model.md § Redis keys. Nothing outside
 * this tuple may be created — a new background concern becomes a new *job name*
 * on an existing queue (as `dek.rewrap` does on `reconcile`).
 */
import { z } from 'zod';

export const QUEUE_NAMES = [
  'crawl',
  'parse',
  'embed',
  'notify',
  'purge',
  'reconcile',
  'export',
  'import',
  'webhook',
] as const;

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
 * Ingestion payloads (E3, docs/05-ingestion.md § Pipeline).
 *
 * The pipeline is `source.ingest` → `crawl.page`* → `parse.source` → `embed.document`*, each
 * stage a separate job so a failure retries only the unit that failed: one bad page must not
 * re-crawl a thousand good ones.
 */
export const ingestSourcePayload = baseJobPayload.extend({
  sourceId: z.string().min(1),
  botId: z.string().min(1),
  /** A re-sync skips unchanged documents; a first run has nothing to compare against. */
  resync: z.boolean().default(false),
});

export const crawlPagePayload = baseJobPayload.extend({
  sourceId: z.string().min(1),
  botId: z.string().min(1),
  url: z.string().min(1),
  depth: z.number().int().min(0).default(0),
  /** Force a headless render for this page rather than deciding from the response. */
  render: z.boolean().default(false),
});

export const parseSourcePayload = baseJobPayload.extend({
  sourceId: z.string().min(1),
  botId: z.string().min(1),
});

export const embedDocumentPayload = baseJobPayload.extend({
  sourceId: z.string().min(1),
  botId: z.string().min(1),
  documentId: z.string().min(1),
});

/**
 * Notify the customer that a conversation has been handed off (docs/10 § Behavior step 2).
 *
 * Only ids travel: the transcript is read by the processor inside the tenant scope. A
 * payload carrying the transcript would put visitor text into Redis, where it outlives the
 * account's retention window and is not covered by the deletion path (docs/16 § Privacy).
 */
export const notifyHandoffPayload = baseJobPayload.extend({
  conversationId: z.string().min(1),
  botId: z.string().min(1),
  reason: z.enum(['visitor_requested', 'double_fallback', 'keyword']),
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

/** Remove a source's documents, chunks and vectors. docs/05 acceptance I6. */
export const purgeSourcePayload = baseJobPayload.extend({
  sourceId: z.string().min(1),
  botId: z.string().min(1),
});

/** Job names, grouped by the queue they run on. */
export const JOB_NAMES = {
  reconcile: { rewrapDeks: 'dek.rewrap' },
  crawl: { ingestSource: 'source.ingest', crawlPage: 'crawl.page' },
  parse: { parseSource: 'parse.source' },
  embed: { embedDocument: 'embed.document' },
  purge: { purgeSource: 'purge.source' },
  notify: { handoff: 'notify.handoff', unanswered: 'notify.unanswered' },
} as const;

export const JOB_PAYLOAD_SCHEMAS = {
  'dek.rewrap': rewrapJobPayload,
  'source.ingest': ingestSourcePayload,
  'crawl.page': crawlPagePayload,
  'parse.source': parseSourcePayload,
  'embed.document': embedDocumentPayload,
  'purge.source': purgeSourcePayload,
  'notify.handoff': notifyHandoffPayload,
  'notify.unanswered': notifyUnansweredPayload,
} as const;

export type JobName = keyof typeof JOB_PAYLOAD_SCHEMAS;
export type JobPayload<N extends JobName> = z.infer<(typeof JOB_PAYLOAD_SCHEMAS)[N]>;
