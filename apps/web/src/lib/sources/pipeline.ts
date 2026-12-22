/**
 * Which job starts docs/05 § Pipeline for a source.
 *
 * docs/05 opens with the fork: "`source.created` → `crawl` (website/url) or `parse`
 * (file/text/qna)". Those are two different queues with two different processors, and this
 * route is the only producer of either — nothing downstream re-routes. apps/worker's
 * `source.ingest` processor refuses what it does not fetch ("parse.source owns files, text
 * and Q&A; this queue only handles fetched pages") and returns `{ skipped: true }`, so a
 * text or Q&A source sent to `source.ingest` is dropped on the floor: it sits at `queued`
 * forever, never parsed, never embedded, never `ready`, and acceptance I4 has no
 * authoritative chunk to boost.
 *
 * Hence the fan-out lives here, next to the two routes that enqueue, rather than as a
 * ternary repeated in each.
 */
import { enqueue } from '@chatninja/core';
import type { SourceType } from '@chatninja/db/models';

/** The types apps/worker's crawl queue fetches; everything else is parsed from storage. */
const CRAWLED_TYPES: readonly SourceType[] = ['website', 'url'];

export type EntryJob = 'source.ingest' | 'parse.source';

export function entryJobFor(type: SourceType): EntryJob {
  return CRAWLED_TYPES.includes(type) ? 'source.ingest' : 'parse.source';
}

export interface IngestRequest {
  type: SourceType;
  /** Hex ids: the payload schemas in packages/shared take strings, not ObjectIds. */
  sourceId: string;
  botId: string;
  /** Only the crawl half can skip unchanged pages, so only it carries the flag (I5). */
  resync: boolean;
}

/** Enqueues the one job that starts this source's pipeline, and returns its id. */
export async function enqueueIngest(request: IngestRequest): Promise<string> {
  const { sourceId, botId } = request;

  if (entryJobFor(request.type) === 'source.ingest') {
    return enqueue('source.ingest', { sourceId, botId, resync: request.resync });
  }
  return enqueue('parse.source', { sourceId, botId });
}
