/**
 * `embed.document` — the last stage of docs/05-ingestion.md § Pipeline.
 *
 * Chunk one parsed document, embed the chunks on the *customer's* key (CLAUDE.md rule 1),
 * compute the sparse BM25 side in-process because docs/05 § Embedding says it costs the
 * customer nothing, upsert both vectors to Qdrant, and write one `chunks` row per point.
 *
 * Three things here are load-bearing and easy to get wrong:
 *
 *  - **The dimension is detected, never assumed** (docs/05 § Embedding). A customer may point
 *    an OpenAI-compatible base URL at a model we have never heard of, so the width comes from
 *    the first response's vector length and is stored on the source; it also picks the
 *    collection, since docs/04 § Qdrant shards by dimension (`chunks_1536`, …).
 *  - **Point ids are deterministic**, derived from `(documentId, ord, sha256(content))`.
 *    BullMQ retries this job three times (docs/05 § Pipeline); random uuids would strand a
 *    fresh set of orphan vectors in Qdrant on every attempt, violating docs/04 § Invariants 1
 *    until the nightly reconciliation swept them up. Deterministic ids make the stage
 *    idempotent instead: re-running it overwrites its own points.
 *  - **Qdrant is written before Mongo, and stale points are deleted last.** Of the two
 *    possible inconsistencies the reconciliation job can only repair one cheaply — a point
 *    with no chunk row is deleted, a chunk row with no point would need a re-embed on the
 *    customer's key — so the expensive half goes first.
 */
import { createHash } from 'node:crypto';

import {
  assertEmbeddingDim,
  bm25Encode,
  chunkMarkdown,
  collectionForDim,
  countTokens,
  enqueue,
  ensureCollection,
  isEmbeddingDim,
  qdrant,
  upsertChunks,
  type EmbeddingDim,
  type SparseVector,
} from '@chatninja/core';
import {
  Bot,
  Chunk,
  CrawledDocument,
  ProviderKey,
  requireAccountId,
  Source,
  type SourceType,
} from '@chatninja/db';
import {
  embed as defaultEmbed,
  isProviderError as defaultIsProviderError,
  resolveKey as defaultResolveKey,
  type ResolvedKey,
} from '@chatninja/llm';
import { logger } from '@chatninja/shared';
import type { Job } from 'bullmq';
import { Types } from 'mongoose';

import { defineProcessor } from '../../lib/defineProcessor';

import { EMBED_BATCH_SIZE, intoBatches } from './batches';

type StageLogger = ReturnType<typeof logger>;

/**
 * docs/02 § Scope by version fixes embeddings to OpenAI or an OpenAI-compatible
 * `/embeddings`; this is the cheapest of those and what the bot builder offers first. Only a
 * fallback — the bot's own choice wins whenever it has one.
 */
const DEFAULT_EMBEDDING_MODEL = 'text-embedding-3-small';

/** `sources.error` is `maxlength: 1000` (packages/db/src/models/source.ts). */
const MAX_ERROR_LENGTH = 1000;

/**
 * docs/05 § Embedding: "retry on 5xx". Two in-stage retries before the failure is handed
 * back to BullMQ's three exponential attempts — a provider blip should not cost a whole job
 * cycle, but a real outage must still reach the source's `error` status.
 */
const RETRY_DELAYS_MS = [1_000, 4_000] as const;

export interface EmbedDocumentResult {
  chunks: number;
  dimensions: number;
  embeddingModel: string;
  /** Points superseded by this run and deleted from Qdrant afterwards. */
  replaced: number;
  skipped: boolean;
  /**
   * True when the document's chunk set was already embedded on this model and the provider
   * was therefore not called at all. docs/05 acceptance I5 counts embedding calls.
   */
  unchanged: boolean;
}

/** One chunk on its way to Qdrant, before it has an embedding. */
interface Piece {
  content: string;
  heading: string | null;
  ord: number;
  tokens: number;
  authoritative: boolean;
}

/**
 * A chunk's identity, which depends only on its text and its position — never on the vector.
 * That is what lets the stage decide whether the provider needs to be called at all.
 */
interface ChunkIdentity {
  /** The Qdrant point id, and `chunks.qdrantId` — docs/04 § Invariants 1 makes these one value. */
  qdrantId: string;
  chunkId: Types.ObjectId;
  hash: string;
}

interface IdentifiedPiece extends ChunkIdentity {
  piece: Piece;
}

interface PreparedPoint extends IdentifiedPiece {
  dense: number[];
  sparse: SparseVector;
}

/** The `chunks` columns this stage reads back before it writes. */
interface PreviousChunk {
  qdrantId: string;
  dim: number;
  embeddingModel: string;
}

interface EmbeddingGateway {
  embed: typeof defaultEmbed;
  resolveKey: typeof defaultResolveKey;
  isProviderError: typeof defaultIsProviderError;
}

const defaultGateway: EmbeddingGateway = {
  embed: defaultEmbed,
  resolveKey: defaultResolveKey,
  isProviderError: defaultIsProviderError,
};

let gateway: EmbeddingGateway = defaultGateway;

/**
 * Test hook for I5: the acceptance criterion counts embedding *calls*, so the harness
 * replaces the provider without standing up a mock HTTP server.
 */
export function setEmbeddingGateway(next?: Partial<EmbeddingGateway>): void {
  gateway = next === undefined ? defaultGateway : { ...defaultGateway, ...next };
}

export const embedDocumentProcessor = defineProcessor(
  'embed.document',
  async ({ job, data, log }) => {
    try {
      const result = await embedDocument(
        { botId: data.botId, sourceId: data.sourceId, documentId: data.documentId },
        log,
      );
      log.info(
        { documentId: data.documentId, chunks: result.chunks, dim: result.dimensions },
        result.skipped
          ? 'document had no text to embed'
          : result.unchanged
            ? 'document already embedded on this model; provider not called'
            : 'document embedded',
      );
      return result;
    } catch (error) {
      await recordFailure(data, error, job);
      throw error;
    }
  },
);

/**
 * Embeds one document and replaces whatever it had before.
 *
 * Exported separately from the processor so the re-embed path and the reconciliation job can
 * repair a single document without going through the queue.
 */
export async function embedDocument(
  target: { botId: string; sourceId: string; documentId: string },
  log: StageLogger = logger(),
): Promise<EmbedDocumentResult> {
  const accountId = requireAccountId('embedDocument');
  const documentId = new Types.ObjectId(target.documentId);
  const sourceId = new Types.ObjectId(target.sourceId);

  const document = await CrawledDocument.findById(documentId).lean();
  if (!document) throw new Error(`Document ${target.documentId} no longer exists`);
  const source = await Source.findById(sourceId).lean();
  if (!source) throw new Error(`Source ${target.sourceId} no longer exists`);

  const settings = await embeddingSettings(target.botId);

  /*
   * Read what this document already has BEFORE writing anything. After the upsert the rows
   * have been updated in place, so the old dimension — the one that says which Qdrant
   * collection the superseded points live in — would be gone.
   */
  const previous: PreviousChunk[] = await Chunk.find({ documentId })
    .select('qdrantId dim embeddingModel')
    .lean();

  const pieces = chunkPieces(source.type, document.content ?? '');
  if (pieces.length === 0) {
    // docs/05 § File parsing: a PDF with no text layer reaches this stage empty. It is not a
    // failure of the source — the other pages still index — so the document alone is marked.
    await CrawledDocument.updateOne(
      { _id: documentId },
      { $set: { status: 'skipped', error: 'No text to embed' } },
    );
    await settleSource(sourceId, settings.model, source.dimensions ?? 0);
    return {
      chunks: 0,
      dimensions: 0,
      embeddingModel: settings.model,
      replaced: 0,
      skipped: true,
      unchanged: false,
    };
  }

  const identified = pieces.map((piece) => ({
    piece,
    ...identify(target.documentId, piece),
  }));
  const unchanged =
    previous.length === identified.length &&
    previous.length > 0 &&
    previous.every((row) => row.embeddingModel === settings.model) &&
    identified.every((item) => previous.some((row) => row.qdrantId === item.qdrantId));

  if (unchanged) {
    await CrawledDocument.updateOne(
      { _id: documentId },
      { $set: { status: 'embedded', error: null } },
    );
    const dim = previous[0]?.dim ?? 0;
    await settleSource(sourceId, settings.model, dim);
    return {
      chunks: identified.length,
      dimensions: dim,
      embeddingModel: settings.model,
      replaced: 0,
      skipped: false,
      unchanged: true,
    };
  }

  const key = await gateway.resolveKey({
    keyId: settings.keyId,
    kind: 'embedding',
    allowTrial: false,
  });
  const { vectors, dimensions } = await embedPieces(pieces, settings.model, key, target.botId, log);
  // Detected, then checked against the three collections docs/04 § Qdrant defines. Failing
  // here names the model, which is what the owner needs; failing later would silently create
  // a fourth collection that retrieval never queries.
  const dim = assertEmbeddingDim(dimensions, `embedding model ${settings.model}`);

  const points = pieces.map((piece, index) => {
    const dense = vectors[index];
    // noUncheckedIndexedAccess: embedPieces already guarantees the counts line up, but the
    // pairing is positional and a silent mismatch would index every chunk under the wrong
    // vector, so it is asserted rather than asserted-by-cast.
    if (!dense) throw new Error(`The provider returned no vector for chunk ${piece.ord}`);
    return prepare(target.documentId, piece, dense);
  });

  // The collection is created here rather than by a migration because, per docs/05
  // § Embedding, nothing knows the width until the customer's provider has answered.
  await ensureCollection(dim);
  // upsertChunks batches at 100 and retries internally (packages/core/src/qdrant.ts), so the
  // whole set goes in one call; batching it again here would only shrink its batches.
  await upsertChunks(
    points.map((point) => ({
      qdrantId: point.qdrantId,
      dense: point.dense,
      sparse: point.sparse,
      // docs/04 § Qdrant fixes the payload; `accountId` is in it so a filter can be
      // tenant-scoped in the vector store as well as in Mongo (CLAUDE.md rule 5).
      payload: {
        accountId,
        botId: target.botId,
        sourceId: target.sourceId,
        documentId: target.documentId,
        chunkId: point.chunkId.toHexString(),
        authoritative: point.piece.authoritative,
      },
    })),
    dim,
  );

  await Chunk.bulkWrite(
    points.map((point) => ({
      updateOne: {
        // Keyed on the deterministic `_id` so a retry updates its own row instead of
        // colliding with the `qdrantId_uniq` index.
        filter: { _id: point.chunkId },
        update: {
          $set: {
            botId: new Types.ObjectId(target.botId),
            sourceId,
            documentId,
            ord: point.piece.ord,
            content: point.piece.content,
            tokens: point.piece.tokens,
            heading: point.piece.heading,
            authoritative: point.piece.authoritative,
            qdrantId: point.qdrantId,
            embeddingModel: settings.model,
            dim,
            hash: point.hash,
          },
        },
        upsert: true,
      },
    })),
  );

  const replaced = await dropSuperseded(previous, points, documentId, dim, log);

  await CrawledDocument.updateOne(
    { _id: documentId },
    { $set: { status: 'embedded', error: null } },
  );
  await settleSource(sourceId, settings.model, dim);

  return {
    chunks: points.length,
    dimensions: dim,
    embeddingModel: settings.model,
    replaced,
    skipped: false,
    unchanged: false,
  };
}

/**
 * docs/05 § Embedding: "Re-embed job when bot embedding model changes".
 *
 * This is only the fan-out — the replace-then-delete that keeps retrieval whole while the
 * model changes lives in `embedDocument`, so a single repaired document gets it too. Sources
 * already on the new model are skipped, which is what keeps a model change from re-billing
 * the customer for content that did not move.
 */
export async function reembedBot(botId: string): Promise<number> {
  const settings = await embeddingSettings(botId);
  const sources = await Source.find({ botId: new Types.ObjectId(botId) })
    .select('_id embeddingModel')
    .lean();

  let queued = 0;
  for (const source of sources) {
    if (source.embeddingModel === settings.model) continue;

    const documents = await CrawledDocument.find({
      sourceId: source._id,
      status: { $in: ['parsed', 'embedded'] },
    })
      .select('_id')
      .lean();

    for (const document of documents) {
      await enqueue('embed.document', {
        botId,
        sourceId: source._id.toHexString(),
        documentId: document._id.toHexString(),
      });
      queued += 1;
    }

    // Flip the status before the jobs run so the sources UI shows work in progress rather
    // than a `ready` source quietly serving vectors from the outgoing model.
    await Source.updateOne({ _id: source._id }, { $set: { status: 'embedding', error: null } });
  }

  logger().info({ botId, model: settings.model, queued }, 're-embed fan-out complete');
  return queued;
}

/**
 * The bot owns the embedding model and the key, but the E1 `bots` schema is frozen to six
 * paths and `models.meta.test.ts` fails the build if this epic widens it, so the two fields
 * are read defensively: present once the bot builder ships them, absent today.
 */
interface BotEmbeddingFields {
  embeddingModel?: string | null;
  embeddingKeyId?: Types.ObjectId | string | null;
}

async function embeddingSettings(botId: string): Promise<{ model: string; keyId: string | null }> {
  const bot = (await Bot.findById(botId).lean()) as BotEmbeddingFields | null;
  if (!bot) throw new Error(`Bot ${botId} no longer exists`);

  const model = bot.embeddingModel ?? DEFAULT_EMBEDDING_MODEL;
  if (bot.embeddingKeyId) return { model, keyId: String(bot.embeddingKeyId) };

  /*
   * No key pinned to the bot: fall back to the account's embedding key. A chat key is never
   * borrowed — docs/02 § Scope by version notes an Anthropic bot still needs a separate
   * OpenAI-compatible key for embeddings, and silently reaching for the chat key would spend
   * it against an endpoint that does not exist.
   */
  const fallback = await ProviderKey.findOne({ kind: 'embedding', status: { $ne: 'invalid' } })
    .sort({ lastVerifiedAt: -1, createdAt: -1 })
    .select('_id')
    .lean();

  return { model, keyId: fallback ? fallback._id.toHexString() : null };
}

/**
 * docs/05 § Chunking, with one exception from § Text and Q&A: a Q&A pair is one document, one
 * chunk, `authoritative: true`. It is never split, because separating the answer from its
 * question destroys the pair that docs/02 § Retrieval math boosts by 1.5x — and that boost is
 * what makes "add as Q&A" change an answer immediately.
 */
function chunkPieces(sourceType: SourceType, markdown: string): Piece[] {
  const text = markdown.trim();
  if (text === '') return [];

  if (sourceType === 'qna') {
    return [
      {
        content: text,
        heading: null,
        ord: 0,
        tokens: countTokens(text),
        authoritative: true,
      },
    ];
  }

  return chunkMarkdown(text).map((chunk) => ({
    content: chunk.content,
    heading: chunk.heading ?? null,
    ord: chunk.ord,
    tokens: chunk.tokens,
    authoritative: false,
  }));
}

/**
 * Embeds every piece, in batches of 100, and reports the dimension the provider actually
 * returned.
 *
 * docs/05 § Embedding: the dimension is detected from the first response. A later batch that
 * disagrees means the endpoint switched models mid-document, which would put vectors of two
 * widths in one collection — a corruption Qdrant would accept and retrieval would not.
 */
async function embedPieces(
  pieces: Piece[],
  model: string,
  key: ResolvedKey,
  botId: string,
  log: StageLogger,
): Promise<{ vectors: number[][]; dimensions: number }> {
  const vectors: number[][] = [];
  let dimensions = 0;

  for (const batch of intoBatches(pieces, EMBED_BATCH_SIZE)) {
    const response = await withRetry(
      () =>
        gateway.embed({ texts: batch.map((piece) => piece.content), model }, key, {
          kind: 'embed',
          botId,
        }),
      log,
      'embeddings',
    );

    if (response.vectors.length !== batch.length) {
      throw new Error(
        `The embedding provider returned ${response.vectors.length} vectors for ${batch.length} chunks`,
      );
    }
    if (dimensions === 0) dimensions = response.dimensions;
    else if (response.dimensions !== dimensions) {
      throw new Error(
        `The embedding provider changed dimension mid-document (${dimensions} then ${response.dimensions})`,
      );
    }

    vectors.push(...response.vectors);
  }

  if (dimensions <= 0) throw new Error('The embedding provider returned vectors of width 0');
  return { vectors, dimensions };
}

function identify(documentId: string, piece: Piece): ChunkIdentity {
  const hash = createHash('sha256').update(piece.content).digest('hex');
  /*
   * Identity is content-addressed, so the same document re-run produces the same ids and the
   * upsert is a no-op; a *changed* chunk gets a new id and its predecessor falls out as
   * superseded. Both Mongo `_id` and the Qdrant point id come from the one digest, which is
   * what keeps docs/04 § Invariants 1 true by construction rather than by reconciliation.
   */
  const identity = createHash('sha256').update(`${documentId}:${piece.ord}:${hash}`).digest('hex');
  return {
    qdrantId: pointUuid(identity),
    chunkId: new Types.ObjectId(identity.slice(0, 24)),
    hash,
  };
}

function prepare(documentId: string, piece: Piece, dense: number[]): PreparedPoint {
  return {
    ...identify(documentId, piece),
    piece,
    dense,
    sparse: bm25Encode(piece.content),
  };
}

/**
 * Reshapes a sha256 digest into an RFC-4122 uuid. Qdrant accepts only a uuid or an unsigned
 * 64-bit integer as a point id, and docs/04 § chunks types `qdrantId` as a uuid, so the digest
 * is re-shaped rather than truncated into a number.
 */
function pointUuid(digestHex: string): string {
  const hex = digestHex.slice(0, 32);
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${variant}${hex.slice(18, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/**
 * Deletes named points from one collection.
 *
 * packages/core/src/qdrant.ts exposes only `deleteByFilter`, which is the right shape for the
 * two deletes docs/04 § Qdrant names — a whole source, a whole bot. This stage works one
 * document at a time, so deleting by `{sourceId}` would take its siblings' points with it;
 * the point-id selector is used directly instead, through core's client and collection naming
 * so nothing here re-derives either.
 */
async function deletePoints(dim: EmbeddingDim, ids: string[]): Promise<void> {
  await qdrant().delete(collectionForDim(dim), { wait: true, points: ids });
}

/**
 * Deletes the points this run superseded — and only now that the new ones are safely in.
 *
 * docs/05 § Embedding: "old points deleted after success". Two kinds go: a chunk whose content
 * changed, and — when the bot's embedding model changed width — every point of the old
 * dimension, which lives in a different collection (docs/04 § Qdrant) and so is not overwritten
 * by the upsert above. Deleting these first would leave the bot with a hole in its index for
 * the length of a provider call.
 */
async function dropSuperseded(
  previous: { qdrantId: string; dim: number }[],
  points: PreparedPoint[],
  documentId: Types.ObjectId,
  dimensions: EmbeddingDim,
  log: StageLogger,
): Promise<number> {
  const kept = new Set(points.map((point) => point.qdrantId));
  const stale = previous.filter((row) => !kept.has(row.qdrantId) || row.dim !== dimensions);
  if (stale.length === 0) return 0;

  const byDimension = new Map<number, string[]>();
  for (const row of stale) {
    const ids = byDimension.get(row.dim) ?? [];
    ids.push(row.qdrantId);
    byDimension.set(row.dim, ids);
  }

  for (const [width, ids] of byDimension) {
    if (!isEmbeddingDim(width)) {
      // A row written before this dimension was retired from SUPPORTED_DIMS. There is no
      // collection left to delete it from, so the Mongo row is dropped and the reconciliation
      // job is left to notice anything that survives.
      log.warn({ dim: width, points: ids.length }, 'stale chunks in an unsupported dimension');
      continue;
    }
    for (const batch of intoBatches(ids, EMBED_BATCH_SIZE)) {
      await withRetry(() => deletePoints(width, batch), log, 'qdrant delete');
    }
  }

  const orphaned = previous.filter((row) => !kept.has(row.qdrantId)).map((row) => row.qdrantId);
  if (orphaned.length > 0) {
    await Chunk.deleteMany({ documentId, qdrantId: { $in: orphaned } });
  }

  return stale.length;
}

/**
 * Advances the source once this document is done.
 *
 * The source is `ready` only when no document is still waiting to be embedded; a document
 * that errored or had no text does not hold it open, because docs/05 acceptance I1 expects a
 * 1,000-page site to reach `ready` with ≥ 95% of pages parsed, not 100%.
 */
async function settleSource(
  sourceId: Types.ObjectId,
  embeddingModel: string,
  dimensions: number,
): Promise<void> {
  const outstanding = await CrawledDocument.countDocuments({
    sourceId,
    status: { $in: ['pending', 'parsed'] },
  });
  const chunks = await Chunk.countDocuments({ sourceId });
  const current = await Source.findById(sourceId).select('status').lean();

  // Crawl owns `crawling`. Flipping to `ready` here while page jobs are still
  // queued is how I1 reported ready with 8 of 1,000 pages: the first embeds
  // saw zero outstanding documents because the rest had not been fetched yet.
  const status =
    current?.status === 'crawling' ? 'crawling' : outstanding === 0 ? 'ready' : 'embedding';

  await Source.updateOne(
    { _id: sourceId },
    {
      $set: {
        chunks,
        status,
        error: null,
        embeddingModel,
        ...(dimensions > 0 ? { dimensions } : {}),
        ...(status === 'ready' ? { lastSyncedAt: new Date() } : {}),
      },
    },
  );

  if (status === 'ready') {
    const source = await Source.findById(sourceId).select('botId').lean();
    if (source) {
      await Bot.updateOne({ _id: source.botId }, { $inc: { contentVersion: 1 } });
    }
  }
}

/** docs/05 § Embedding: "on failure mark source `error` with the provider message". */
async function recordFailure(
  data: { sourceId: string; documentId: string },
  error: unknown,
  job: Job,
): Promise<void> {
  const message = failureMessage(error);

  await CrawledDocument.updateOne(
    { _id: new Types.ObjectId(data.documentId) },
    { $set: { status: 'error', error: message } },
  );

  // Only once BullMQ has spent its three attempts (docs/05 § Pipeline). Marking the source on
  // the first failure would flap it to `error` and back while the retries are still running,
  // and the owner would see a red source that fixes itself.
  if (!isFinalAttempt(job)) return;

  await Source.updateOne(
    { _id: new Types.ObjectId(data.sourceId) },
    { $set: { status: 'error', error: message } },
  );
}

function failureMessage(error: unknown): string {
  if (gateway.isProviderError(error)) {
    // `detail` is the provider's own words, already run through the shared redactor, and
    // docs/07 G3 allows an owner to see it.
    const parts = error.detail ? [error.message, error.detail] : [error.message];
    return parts.join(' — ').slice(0, MAX_ERROR_LENGTH);
  }
  return (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR_LENGTH);
}

/** `attemptsMade` counts *finished* attempts in BullMQ 6, so the current one is not in it yet. */
function isFinalAttempt(job: Job): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

async function withRetry<T>(
  operation: () => Promise<T>,
  log: StageLogger,
  what: string,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const delay = RETRY_DELAYS_MS[attempt];
      if (delay === undefined || !isTransient(error)) throw error;
      log.warn({ err: error, what, attempt: attempt + 1 }, 'transient failure; retrying');
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

/**
 * docs/05 § Embedding says "retry on 5xx". The gateway has already classified a provider
 * failure, and its `retryable` flag is 5xx plus the 429 and timeout that docs/06 § Failure
 * handling also wants retried, so it is used directly. Qdrant's client throws its own error
 * carrying an HTTP status, which is checked the plain way.
 */
function isTransient(error: unknown): boolean {
  if (gateway.isProviderError(error)) return error.retryable;
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 500;
}
