/**
 * docs/04-data-model.md § Qdrant · docs/02 § Retrieval math.
 *
 * Runs against the real Qdrant from infra/docker-compose.dev.yml. It has to: the things
 * worth asserting here — that RRF fusion over two named vectors actually surfaces a
 * lexical-only match, that `modifier: idf` is accepted, that a payload filter is applied
 * *before* ranking — are properties of the server, not of this code, and a mocked client
 * would assert only that we can spell the request body.
 *
 * The isolation case is the one that matters most: two bots, identical vectors, and a
 * search that must never cross between them (CLAUDE.md rule 5).
 */
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { resetEnv } from '@chatninja/shared';
import { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  bm25Encode,
  bm25Tokenize,
  collectionForDim,
  deleteByFilter,
  ensureCollection,
  qdrant,
  resetQdrant,
  scrollChunkIds,
  searchHybrid,
  upsertChunks,
  type ChunkPayload,
  type ChunkPoint,
} from './qdrant';

const DIM = 768;
const COLLECTION = collectionForDim(DIM);

const accountA = new Types.ObjectId().toHexString();
const accountB = new Types.ObjectId().toHexString();
const botA = new Types.ObjectId().toHexString();
const botB = new Types.ObjectId().toHexString();
const botBulk = new Types.ObjectId().toHexString();
const sourceA1 = new Types.ObjectId().toHexString();
const sourceA2 = new Types.ObjectId().toHexString();

/**
 * One-hot vectors: cosine similarity is 1 against themselves and exactly 0 against every
 * other axis, so "which point is nearest" is arithmetic rather than a judgement call.
 */
function axis(index: number): number[] {
  const vector = new Array<number>(DIM).fill(0);
  vector[index] = 1;
  return vector;
}

function point(overrides: {
  botId: string;
  accountId: string;
  sourceId: string;
  denseAxis: number;
  text: string;
  authoritative?: boolean;
}): ChunkPoint {
  const payload: ChunkPayload = {
    accountId: overrides.accountId,
    botId: overrides.botId,
    sourceId: overrides.sourceId,
    documentId: new Types.ObjectId().toHexString(),
    chunkId: new Types.ObjectId().toHexString(),
    authoritative: overrides.authoritative ?? false,
  };
  return {
    qdrantId: randomUUID(),
    dense: axis(overrides.denseAxis),
    sparse: bm25Encode(overrides.text),
    payload,
  };
}

// Bot A: one point findable only by vector, one findable only by word.
const DENSE_AXIS = 10;
const RARE_TERM = 'zarkonium';
const denseOnly = point({
  accountId: accountA,
  botId: botA,
  sourceId: sourceA1,
  denseAxis: DENSE_AXIS,
  text: 'Our refund window is thirty days from delivery.',
});
const sparseOnly = point({
  accountId: accountA,
  botId: botA,
  sourceId: sourceA2,
  denseAxis: 500,
  text: `The ${RARE_TERM} alloy is used in the casing.`,
  authoritative: true,
});
const filler = [600, 601, 602, 603].map((denseAxis, i) =>
  point({
    accountId: accountA,
    botId: botA,
    sourceId: sourceA1,
    denseAxis,
    text: `Unrelated support article number ${i} about shipping and packaging.`,
  }),
);

// Bot B, another account, sitting on the exact vector and words bot A searches for.
const foreign = point({
  accountId: accountB,
  botId: botB,
  sourceId: new Types.ObjectId().toHexString(),
  denseAxis: DENSE_AXIS,
  text: `Competitor handbook: refund window, ${RARE_TERM} alloy, thirty days.`,
});

beforeAll(async () => {
  await ensureCollection(DIM);
  await upsertChunks([denseOnly, sparseOnly, ...filler, foreign], DIM);
});

afterAll(async () => {
  for (const botId of [botA, botB, botBulk]) await deleteByFilter({ botId }, DIM);
});

describe('bm25Encode', () => {
  it('tokenises lowercase, stem-free, dropping single characters', () => {
    expect(bm25Tokenize('Refund-Policy: 30 days, a B2B customer!')).toEqual([
      'refund',
      'policy',
      '30',
      'days',
      'b2b',
      'customer',
    ]);
  });

  it('is deterministic and emits ascending unique indices', () => {
    const first = bm25Encode('refund policy refund window');
    const second = bm25Encode('refund policy refund window');

    expect(first).toEqual(second);
    expect(new Set(first.indices).size).toBe(first.indices.length);
    expect([...first.indices].sort((a, b) => a - b)).toEqual(first.indices);
    // "refund" twice, "policy" and "window" once → three distinct terms.
    expect(first.indices).toHaveLength(3);
  });

  it('saturates term frequency rather than scaling linearly', () => {
    const once = bm25Encode('refund');
    const tenTimes = bm25Encode(
      'refund refund refund refund refund refund refund refund refund refund',
    );
    const onceValue = once.values[0] ?? 0;
    const tenValue = tenTimes.values[0] ?? 0;

    expect(tenValue).toBeGreaterThan(onceValue);
    // k1 = 1.2 caps the ratio at (k1 + 1)/k1 ≈ 1.83, nowhere near 10×.
    expect(tenValue / onceValue).toBeLessThan(3);
  });

  it('returns an empty vector for text with no usable terms', () => {
    expect(bm25Encode('  — ?! ')).toEqual({ indices: [], values: [] });
  });
});

describe('ensureCollection', () => {
  it('creates named dense and sparse vectors with payload indexes, idempotently', async () => {
    await ensureCollection(DIM);

    const info = await qdrant().getCollection(COLLECTION);
    const vectors = info.config.params.vectors as Record<
      string,
      { size: number; distance: string }
    >;

    expect(vectors['dense']?.size).toBe(DIM);
    expect(vectors['dense']?.distance).toBe('Cosine');
    // `modifier: idf` is what lets bm25Encode stay corpus-free.
    expect(info.config.params.sparse_vectors?.['sparse']?.modifier).toBe('idf');
    expect(Object.keys(info.payload_schema)).toEqual(expect.arrayContaining(['botId', 'sourceId']));
  });
});

describe('search', () => {
  it('finds the nearest point on the dense vector alone', async () => {
    const response = await qdrant().query(COLLECTION, {
      query: axis(DENSE_AXIS),
      using: 'dense',
      filter: { must: [{ key: 'botId', match: { value: botA } }] },
      limit: 3,
      with_payload: true,
    });

    expect(response.points[0]?.id).toBe(denseOnly.qdrantId);
    expect(response.points[0]?.score).toBeCloseTo(1, 5);
  });

  it('fuses dense and sparse so a lexical-only match still surfaces', async () => {
    const hits = await searchHybrid({
      botId: botA,
      dense: axis(DENSE_AXIS),
      sparse: bm25Encode(`what is the ${RARE_TERM} refund window`),
      dim: DIM,
      limit: 20,
    });

    const ids = hits.map((hit) => hit.qdrantId);
    // denseOnly is unreachable by word, sparseOnly is orthogonal by vector: only RRF over
    // both named vectors returns the pair.
    expect(ids).toContain(denseOnly.qdrantId);
    expect(ids).toContain(sparseOnly.qdrantId);
    expect(hits.find((hit) => hit.qdrantId === sparseOnly.qdrantId)?.payload.authoritative).toBe(
      true,
    );
  });

  it('degrades to dense-only when the query has no usable terms', async () => {
    const hits = await searchHybrid({
      botId: botA,
      dense: axis(DENSE_AXIS),
      sparse: bm25Encode('?!'),
      dim: DIM,
      limit: 3,
    });

    expect(hits[0]?.qdrantId).toBe(denseOnly.qdrantId);
  });

  it("never returns another bot's points, even on an identical vector and wording", async () => {
    const hits = await searchHybrid({
      botId: botA,
      dense: axis(DENSE_AXIS),
      sparse: bm25Encode(`${RARE_TERM} refund window thirty days`),
      dim: DIM,
      limit: 20,
    });

    expect(hits.length).toBeGreaterThan(0);
    expect(hits.map((hit) => hit.qdrantId)).not.toContain(foreign.qdrantId);
    expect(hits.every((hit) => hit.payload.botId === botA)).toBe(true);
    expect(hits.every((hit) => hit.payload.accountId === accountA)).toBe(true);

    // And the foreign point really is there to be found — otherwise this asserts nothing.
    const asBotB = await searchHybrid({
      botId: botB,
      dense: axis(DENSE_AXIS),
      sparse: bm25Encode(RARE_TERM),
      dim: DIM,
    });
    expect(asBotB.map((hit) => hit.qdrantId)).toContain(foreign.qdrantId);
  });
});

describe('upsertChunks and scrollChunkIds', () => {
  it('writes more than one batch and scrolls every id back', async () => {
    // 260 crosses both the 100-point upsert batch and the 256-point scroll page.
    const bulk = Array.from({ length: 260 }, (_, i) =>
      point({
        accountId: accountA,
        botId: botBulk,
        sourceId: sourceA1,
        denseAxis: i % DIM,
        text: `bulk chunk ${i}`,
      }),
    );

    await expect(upsertChunks(bulk, DIM)).resolves.toBe(260);

    const ids = await scrollChunkIds(botBulk, DIM);
    expect(new Set(ids)).toEqual(new Set(bulk.map((p) => p.qdrantId)));
  });

  it('rejects a vector whose dimension does not match the collection', async () => {
    const wrong = point({
      accountId: accountA,
      botId: botBulk,
      sourceId: sourceA1,
      denseAxis: 0,
      text: 'wrong size',
    });
    wrong.dense = [1, 2, 3];

    await expect(upsertChunks([wrong], DIM)).rejects.toThrow(/3-dim vector/);
  });
});

describe('deleteByFilter', () => {
  it('removes one source and leaves the rest of the bot intact', async () => {
    const before = await scrollChunkIds(botA, DIM);
    expect(before).toContain(sparseOnly.qdrantId);

    await deleteByFilter({ sourceId: sourceA2 }, DIM);

    const after = await scrollChunkIds(botA, DIM);
    expect(after).not.toContain(sparseOnly.qdrantId);
    expect(after).toContain(denseOnly.qdrantId);
    expect(after).toHaveLength(before.length - 1);

    // I6: retrieval no longer returns the deleted source.
    const hits = await searchHybrid({
      botId: botA,
      dense: axis(500),
      sparse: bm25Encode(RARE_TERM),
      dim: DIM,
    });
    expect(hits.map((hit) => hit.qdrantId)).not.toContain(sparseOnly.qdrantId);
  });

  it('removes every point of a bot', async () => {
    await deleteByFilter({ botId: botB }, DIM);
    await expect(scrollChunkIds(botB, DIM)).resolves.toEqual([]);
  });
});

/**
 * docs/05 § Embedding: "retry on 5xx". Asserted against a stub server rather than the real
 * Qdrant because the interesting case — a transient 503 that succeeds on the next attempt —
 * is one a healthy server will never produce on demand.
 */
describe('retry on 5xx', () => {
  const realUrl = process.env['QDRANT_URL'];
  let server: Server;
  let failuresLeft = 2;
  let requests = 0;

  const ok = (body: unknown) => JSON.stringify({ result: body, status: 'ok', time: 0 });

  beforeAll(async () => {
    server = createServer((request, response) => {
      requests += 1;
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        response.writeHead(503).end('unavailable');
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        request.url?.includes('/points/delete') === true ? ok({}) : ok({ exists: true }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    const address = server.address() as AddressInfo;
    process.env['QDRANT_URL'] = `http://127.0.0.1:${address.port}`;
    resetEnv();
    resetQdrant();
  });

  afterAll(async () => {
    if (realUrl === undefined) delete process.env['QDRANT_URL'];
    else process.env['QDRANT_URL'] = realUrl;
    resetEnv();
    resetQdrant();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  it('retries a 503 and succeeds on a later attempt', async () => {
    await expect(deleteByFilter({ botId: botA }, DIM)).resolves.toBeUndefined();
    // Two rejected attempts, the third succeeds, then the delete itself.
    expect(requests).toBe(4);
  });
});
