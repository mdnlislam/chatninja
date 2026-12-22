/**
 * The vector store. docs/04-data-model.md § Qdrant is authoritative for every shape here:
 * collections named by dimension, named vectors `dense` (cosine) + `sparse`, point id =
 * `chunk.qdrantId`, payload indexes on `botId` and `sourceId`.
 *
 * Two rules shape the API surface:
 *
 *   1. **A collection is keyed by embedding dimension, not by tenant.** Every account's
 *      points share `chunks_1536`, so `botId` in the payload is the only thing standing
 *      between two customers' knowledge bases. It is therefore required on every read
 *      (`searchHybrid`, `scrollChunkIds`) rather than optional — a filter you can forget
 *      is CLAUDE.md rule 5 waiting to happen. There is no exported "search everything".
 *   2. **Qdrant is not Mongo**, so the tenancy plugin cannot help here. Nothing in this
 *      file touches a Mongoose model, which is why none of it needs a tenant context; the
 *      callers (`defineProcessor`, E4's retriever) have one and pass the ids down.
 *
 * Sparse vectors are produced by `bm25Encode` below rather than by the `fastembed` package
 * docs/02 § Retrieval math names — see the note on that function.
 */
import { setTimeout as sleep } from 'node:timers/promises';

import { env, logger } from '@chatninja/shared';
import { QdrantClient } from '@qdrant/js-client-rest';

import { CHUNKING, RETRIEVAL } from './config';

/** docs/04 § Qdrant: one collection per embedding dimension. */
export const SUPPORTED_DIMS = [768, 1536, 3072] as const;
export type EmbeddingDim = (typeof SUPPORTED_DIMS)[number];

export const DENSE_VECTOR = 'dense';
export const SPARSE_VECTOR = 'sparse';

/** docs/05 § Embedding: "Upsert to Qdrant in batches of 100". */
const UPSERT_BATCH = 100;
/** docs/05 § Pipeline: 3 attempts, exponential. Applied per Qdrant call, not per job. */
const RETRY_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 250;
/** Reconciliation streams a whole bot; small enough pages keep the worker's heap flat. */
const SCROLL_PAGE = 256;

export interface SparseVector {
  indices: number[];
  values: number[];
}

/** docs/04 § Qdrant: the exact payload, and nothing else — chunk text lives in Mongo. */
export interface ChunkPayload {
  accountId: string;
  botId: string;
  sourceId: string;
  documentId: string;
  chunkId: string;
  authoritative: boolean;
}

export interface ChunkPoint {
  /** `chunk.qdrantId` (uuid). docs/04 § Invariants 1 makes this the 1:1 link. */
  qdrantId: string;
  dense: number[];
  sparse: SparseVector;
  payload: ChunkPayload;
}

export interface ChunkHit {
  qdrantId: string;
  score: number;
  payload: ChunkPayload;
}

export interface HybridSearchParams {
  botId: string;
  dense: number[];
  sparse: SparseVector;
  dim: EmbeddingDim;
  /**
   * Defaults to the pre-fusion width, not the 6 that reach the prompt: E4 still has to
   * apply the ×1.5 authoritative boost (docs/02 § Retrieval math) before it trims, and a
   * boost applied to an already-trimmed list cannot promote anything.
   */
  limit?: number | undefined;
  /** Optional second `must` on the payload's accountId, for callers that want belt and braces. */
  accountId?: string | undefined;
}

/** What a delete is keyed by. docs/04 § Qdrant: `{sourceId}` on source removal, `{botId}` on bot deletion. */
/**
 * `accountId`, when given, is added to the filter, so a delete can only ever reach points
 * of the tenant that asked. Production callers pass it; it is optional only because the
 * integration fixtures address points by bot alone.
 */
export type ChunkSelector =
  { sourceId: string; accountId?: string } | { botId: string; accountId?: string };

export function isEmbeddingDim(dim: number): dim is EmbeddingDim {
  return (SUPPORTED_DIMS as readonly number[]).includes(dim);
}

/**
 * Boundary check for the embed worker, which learns the dimension from the provider's
 * first response (docs/05 § Embedding) and so holds a plain number. Failing here names the
 * model; failing later would create a fourth collection nothing else knows about.
 */
export function assertEmbeddingDim(dim: number, detail: string): EmbeddingDim {
  if (!isEmbeddingDim(dim)) {
    throw new Error(
      `Unsupported embedding dimension ${dim} (${detail}). docs/04 § Qdrant defines collections ` +
        `for ${SUPPORTED_DIMS.join(', ')} only.`,
    );
  }
  return dim;
}

export function collectionForDim(dim: EmbeddingDim): string {
  return `chunks_${dim}`;
}

let client: QdrantClient | undefined;

export function qdrant(): QdrantClient {
  if (!client) {
    const { QDRANT_URL, QDRANT_API_KEY } = env();
    client = new QdrantClient({
      url: QDRANT_URL,
      // Spread rather than `apiKey: KEY || undefined`: exactOptionalPropertyTypes, and an
      // empty string would be sent as a real (wrong) api-key header.
      ...(QDRANT_API_KEY === '' ? {} : { apiKey: QDRANT_API_KEY }),
      /*
       * The client's built-in version check writes to console.warn on every construction
       * (over plain http it warns twice). docs/16 § Secrets requires stdout to go through
       * the redacting logger, and infra/docker-compose.*.yml pins the server version
       * anyway, so the check buys nothing and costs a round trip plus an unredacted write.
       */
      checkCompatibility: false,
    });
  }
  return client;
}

/** Test hook: a new QDRANT_URL after resetEnv() would otherwise not be picked up. */
export function resetQdrant(): void {
  client = undefined;
}

function statusOf(error: unknown): number | undefined {
  const status: unknown = (error as { status?: unknown } | null | undefined)?.status;
  return typeof status === 'number' ? status : undefined;
}

/**
 * docs/05 § Embedding: "retry on 5xx". Deliberately *only* 5xx and transport failures —
 * a 4xx means the request itself is wrong (bad dimension, unknown collection, bad api
 * key) and retrying it three times just delays the `source.status = error` the operator
 * needs to see.
 */
function isRetryable(error: unknown): boolean {
  const status = statusOf(error);
  if (status !== undefined) return status >= 500;
  const name = (error as { name?: unknown } | null | undefined)?.name;
  return name === 'QdrantClientTimeoutError' || name === 'QdrantClientResourceExhaustedError';
}

async function withRetry<T>(operation: string, fn: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (!isRetryable(error) || attempt === RETRY_ATTEMPTS) throw error;
      logger().warn(
        { operation, attempt, status: statusOf(error) },
        'qdrant call failed, retrying',
      );
      await sleep(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
    }
  }
  throw lastError;
}

function botFilter(botId: string, accountId?: string): Record<string, unknown> {
  const must: Record<string, unknown>[] = [{ key: 'botId', match: { value: botId } }];
  if (accountId !== undefined) must.push({ key: 'accountId', match: { value: accountId } });
  return { must };
}

function selectorFilter(selector: ChunkSelector): Record<string, unknown> {
  const [key, value] =
    'sourceId' in selector
      ? (['sourceId', selector.sourceId] as const)
      : (['botId', selector.botId] as const);
  const must: Record<string, unknown>[] = [{ key, match: { value } }];
  if (selector.accountId !== undefined) {
    must.push({ key: 'accountId', match: { value: selector.accountId } });
  }
  return { must };
}

/**
 * Idempotent: called by the embed worker before every batch rather than by a migration,
 * because the dimension is only known once the customer's provider has answered.
 *
 * The 409 swallow is load-bearing: `defineProcessor` runs embed jobs with per-account
 * concurrency 2, so two jobs for a brand-new account race here on first use.
 */
export async function ensureCollection(dim: EmbeddingDim): Promise<void> {
  const name = collectionForDim(dim);

  const exists = await withRetry('collectionExists', () => qdrant().collectionExists(name));
  if (!exists.exists) {
    try {
      await withRetry('createCollection', () =>
        qdrant().createCollection(name, {
          vectors: { [DENSE_VECTOR]: { size: dim, distance: 'Cosine' } },
          sparse_vectors: {
            /*
             * `idf` makes Qdrant supply the IDF half of BM25 from live collection
             * statistics. That is what lets bm25Encode() below stay corpus-free: it emits
             * only the term-frequency half, which needs nothing but the text in hand.
             */
            [SPARSE_VECTOR]: { modifier: 'idf' },
          },
        }),
      );
    } catch (error) {
      if (statusOf(error) !== 409) throw error;
    }
  }

  // docs/04 § Qdrant: payload indexes on botId and sourceId — the two fields every read
  // and every delete filters by. Re-creating an identical index is a no-op.
  for (const field of ['botId', 'sourceId'] as const) {
    await withRetry(`createPayloadIndex:${field}`, () =>
      qdrant().createPayloadIndex(name, { field_name: field, field_schema: 'keyword', wait: true }),
    );
  }
}

/**
 * Upserts in batches of 100 (docs/05 § Embedding). Returns the number of points written.
 *
 * `wait: true` so that "source.status = ready" is not a lie: the pipeline marks a source
 * ready immediately after this resolves, and a visitor asking a question one second later
 * must find the content.
 */
export async function upsertChunks(points: ChunkPoint[], dim: EmbeddingDim): Promise<number> {
  const name = collectionForDim(dim);

  for (const point of points) {
    if (point.dense.length !== dim) {
      // Caught here rather than by Qdrant, so the message names the offending chunk.
      throw new Error(
        `Chunk ${point.payload.chunkId} has a ${point.dense.length}-dim vector but ${name} stores ${dim}.`,
      );
    }
  }

  for (let offset = 0; offset < points.length; offset += UPSERT_BATCH) {
    const batch = points.slice(offset, offset + UPSERT_BATCH).map((point) => ({
      id: point.qdrantId,
      vector: {
        [DENSE_VECTOR]: point.dense,
        [SPARSE_VECTOR]: { indices: point.sparse.indices, values: point.sparse.values },
      },
      payload: { ...point.payload },
    }));
    await withRetry('upsert', () => qdrant().upsert(name, { wait: true, points: batch }));
  }

  return points.length;
}

/**
 * docs/04 § Qdrant: delete by `{sourceId}` on source removal, `{botId}` on bot deletion.
 *
 * `dim` is optional and omitting it means "every collection". Re-embedding after a model
 * change (docs/05 § Embedding) moves a bot's points between collections, and a delete that
 * only swept the bot's *current* dimension would leave the previous generation behind —
 * deleted content that reappears in retrieval the next time the model is switched back.
 */
export async function deleteByFilter(selector: ChunkSelector, dim?: EmbeddingDim): Promise<void> {
  const filter = selectorFilter(selector);
  const dims = dim === undefined ? SUPPORTED_DIMS : [dim];

  for (const target of dims) {
    const name = collectionForDim(target);
    const exists = await withRetry('collectionExists', () => qdrant().collectionExists(name));
    if (!exists.exists) continue;
    await withRetry('delete', () => qdrant().delete(name, { wait: true, filter }));
  }
}

/**
 * Every point id a bot currently has, for the nightly reconciliation docs/04 § Qdrant
 * mandates: compare against the bot's Mongo `chunks.qdrantId` set, re-upsert what is
 * missing, delete what is orphaned.
 */
export async function scrollChunkIds(botId: string, dim: EmbeddingDim): Promise<string[]> {
  const name = collectionForDim(dim);
  const ids: string[] = [];
  let offset: string | number | undefined;

  do {
    const page = await withRetry('scroll', () =>
      qdrant().scroll(name, {
        filter: botFilter(botId),
        limit: SCROLL_PAGE,
        with_payload: false,
        with_vector: false,
        ...(offset === undefined ? {} : { offset }),
      }),
    );
    for (const point of page.points) ids.push(String(point.id));
    const next = page.next_page_offset;
    offset = typeof next === 'string' || typeof next === 'number' ? next : undefined;
  } while (offset !== undefined);

  return ids;
}

function toChunkPayload(raw: unknown): ChunkPayload | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const payload = raw as Record<string, unknown>;
  const required = ['accountId', 'botId', 'sourceId', 'documentId', 'chunkId'] as const;
  if (required.some((key) => typeof payload[key] !== 'string')) return undefined;
  return {
    accountId: payload['accountId'] as string,
    botId: payload['botId'] as string,
    sourceId: payload['sourceId'] as string,
    documentId: payload['documentId'] as string,
    chunkId: payload['chunkId'] as string,
    authoritative: payload['authoritative'] === true,
  };
}

/**
 * docs/02 § Retrieval math: "dense + sparse fused by Qdrant RRF; top 20 each".
 *
 * Fusion happens server-side (one round trip, one ranking) instead of two searches merged
 * in the worker, which is the whole reason the sparse vector is stored on the same point.
 *
 * The bot filter goes on **each prefetch**, not on the fusion stage: a fusion query has no
 * vectors of its own to filter against, so a top-level filter would be applied to an
 * already-fused list at best and ignored at worst. Filtering each branch is what makes
 * cross-bot leakage impossible, and it is also cheaper — Qdrant prunes before it ranks.
 */
export async function searchHybrid(params: HybridSearchParams): Promise<ChunkHit[]> {
  const { botId, dense, sparse, dim, accountId } = params;
  const limit = params.limit ?? RETRIEVAL.denseLimit;
  const filter = botFilter(botId, accountId);

  const prefetch: Record<string, unknown>[] = [
    { query: dense, using: DENSE_VECTOR, filter, limit: RETRIEVAL.denseLimit },
  ];
  // A query of nothing but stopwords and punctuation encodes to an empty sparse vector,
  // which Qdrant rejects. Degrading to dense-only beats failing the visitor's question.
  if (sparse.indices.length > 0) {
    prefetch.push({
      query: { indices: sparse.indices, values: sparse.values },
      using: SPARSE_VECTOR,
      filter,
      limit: RETRIEVAL.sparseLimit,
    });
  }

  const response = await withRetry('query', () =>
    qdrant().query(collectionForDim(dim), {
      prefetch,
      query: { fusion: 'rrf' },
      limit,
      with_payload: true,
    }),
  );

  const hits: ChunkHit[] = [];
  for (const point of response.points) {
    const payload = toChunkPayload(point.payload);
    if (!payload) {
      // A point without a usable payload cannot be cited (CLAUDE.md rule 4), so it is
      // dropped rather than surfaced; the nightly reconciliation repairs or removes it.
      logger().warn({ qdrantId: String(point.id), botId }, 'qdrant point has no chunk payload');
      continue;
    }
    hits.push({ qdrantId: String(point.id), score: point.score, payload });
  }
  return hits;
}

/* ------------------------------------------------------------------------------------
 * BM25 sparse encoder
 * ---------------------------------------------------------------------------------- */

/**
 * docs/02 § Retrieval math and docs/05 § Embedding call for `fastembed`'s `Qdrant/bm25`
 * "computed in worker (no customer cost)". This is a local implementation of the same
 * idea rather than that package, for two reasons:
 *
 *   - `fastembed` pulls an ONNX runtime with platform-specific native binaries, which the
 *     worker image (already carrying Playwright and ClamAV) does not need to take on for
 *     what is arithmetic over a word list. `Qdrant/bm25` is not even a neural model.
 *   - A sparse index only has to be *self-consistent between ingest and query*. Both sides
 *     call this function, so the only thing a different tokeniser would change is which
 *     arbitrary uint32 a term lands on — never whether a query matches its own corpus.
 *
 * The IDF half of BM25 is not computed here at all: `ensureCollection` declares the sparse
 * vector with `modifier: 'idf'`, so Qdrant applies IDF from live collection statistics at
 * query time. That is strictly better than anything the worker could do, which would have
 * to freeze a document-frequency table at ingest time and let it rot as sources are added.
 */
const BM25_K1 = 1.2;
const BM25_B = 0.75;

/**
 * The `avgdl` denominator. Normally a corpus statistic; here it is a constant of the
 * pipeline, because docs/05 § Chunking makes every chunk ~700 tiktoken tokens by
 * construction. English prose runs about 1.3 BPE tokens per word, so the term count a
 * 700-token chunk tokenises to is ~540.
 */
const BM25_AVG_TERMS = Math.round(CHUNKING.targetTokens / 1.3);

/** Single characters carry no retrieval signal; the ceiling drops base64 blobs and hashes. */
const MIN_TERM_LENGTH = 2;
const MAX_TERM_LENGTH = 40;

/** Lowercase, split on anything that is not a letter or digit. Stem-free by decision. */
export function bm25Tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length >= MIN_TERM_LENGTH && term.length <= MAX_TERM_LENGTH);
}

/**
 * FNV-1a, 32-bit — the hashing trick. Qdrant sparse indices are u32, and a vocabulary is
 * never built or persisted, so ingest and query agree without sharing any state. Two terms
 * colliding in 2^32 merge their frequencies, which is the accepted cost of the trick.
 */
function hashTerm(term: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < term.length; i += 1) {
    hash ^= term.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * The term-frequency half of BM25: `tf·(k1+1) / (tf + k1·(1 − b + b·dl/avgdl))`,
 * with k1 = 1.2 and b = 0.75.
 *
 * Indices come out ascending so the encoding of a given string is byte-identical every
 * time — reconciliation compares content hashes, not vectors, but a stable encoder also
 * means a re-embed of unchanged text produces an unchanged point.
 */
export function bm25Encode(text: string): SparseVector {
  const terms = bm25Tokenize(text);
  const frequencies = new Map<number, number>();
  for (const term of terms) {
    const index = hashTerm(term);
    frequencies.set(index, (frequencies.get(index) ?? 0) + 1);
  }

  const lengthNorm = BM25_K1 * (1 - BM25_B + (BM25_B * terms.length) / BM25_AVG_TERMS);
  const indices = [...frequencies.keys()].sort((a, b) => a - b);
  const values = indices.map((index) => {
    const frequency = frequencies.get(index) ?? 0;
    return (frequency * (BM25_K1 + 1)) / (frequency + lengthNorm);
  });

  return { indices, values };
}
