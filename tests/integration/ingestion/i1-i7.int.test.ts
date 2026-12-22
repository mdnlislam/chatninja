/**
 * docs/05-ingestion.md acceptance I1–I7. Runs the real processors in-process against a
 * fixture HTTP site, Mongo, Redis, Qdrant and MinIO. The embedding provider is replaced
 * so I5 can count calls without a network round trip or a customer key.
 */
import {
  collectionForDim,
  createS3FileStore,
  enqueue,
  ensureCollection,
  fileObjectKey,
  getQueue,
  qdrant,
} from '@chatninja/core';
import { Secret } from '@chatninja/core/vault';
import { Bot, Chunk, CrawledDocument, Source, runWithTenant } from '@chatninja/db';
import { Types } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { scannedPdf, twoPagePdf } from '../../fixtures/pdf';
import { pageHtml, startSiteServer, type FixtureSite } from '../../fixtures/siteServer';

import {
  closeFetchers,
  createFetchers,
  createUrlSource,
  createWebsiteSource,
  DomainLimiter,
  installStorage,
  seedIngestTenant,
  setDomainVerifier,
  setEmbeddingGateway,
  setFetchers,
  startIngestWorkers,
  stopWorkers,
  waitForSource,
  type IngestTenant,
} from './helpers';

const DIM = 1536;

describe('E3 ingestion I1–I7', () => {
  let site: FixtureSite;
  let tenant: IngestTenant;
  let workers: ReturnType<typeof startIngestWorkers>;
  let embedCalls = 0;

  beforeAll(async () => {
    site = await startSiteServer();
    tenant = await seedIngestTenant();
    installStorage();
    setFetchers(createFetchers(new DomainLimiter(8, 0)));
    setEmbeddingGateway({
      resolveKey: () =>
        Promise.resolve({
          secret: new Secret('sk-test-embedding', 'test-embed'),
          provider: 'openai',
          baseUrl: undefined,
          keyId: 'test-embed',
          trial: false,
        }),
      embed: ({ texts }) => {
        embedCalls += 1;
        return Promise.resolve({
          vectors: texts.map(() => Array.from({ length: DIM }, () => 0.01)),
          dimensions: DIM,
          usage: { tokensIn: texts.length, tokensOut: 0 },
        });
      },
    });
    workers = startIngestWorkers();
    await Promise.all(
      (['crawl', 'parse', 'embed', 'purge'] as const).map((name) =>
        getQueue(name).obliterate({ force: true }),
      ),
    );
  }, 30_000);

  afterAll(async () => {
    await stopWorkers(workers ?? []);
    await closeFetchers();
    setEmbeddingGateway();
    setDomainVerifier();
    await site?.close();
  });

  beforeEach(() => {
    embedCalls = 0;
    // Skip DNS/meta lookup on 127.0.0.1; I7 sets the verifier explicitly.
    setDomainVerifier(() => Promise.resolve(false));
  });

  afterEach(() => {
    setFetchers(createFetchers(new DomainLimiter(8, 0)));
  });

  it('I4: a Q&A pair becomes one authoritative chunk', async () => {
    const sourceId = await runWithTenant({ accountId: tenant.accountId }, async () => {
      const [source] = await Source.create([
        {
          botId: new Types.ObjectId(tenant.botId),
          type: 'qna',
          title: 'Refunds',
          qna: { question: 'How do refunds work?', answer: 'Fourteen days, no questions asked.' },
          status: 'queued',
        },
      ]);
      const id = source!._id.toHexString();
      await enqueue('parse.source', { sourceId: id, botId: tenant.botId });
      return id;
    });

    const settled = await waitForSource(tenant.accountId, sourceId, new Set(['ready']), 30_000);
    expect(settled.status).toBe('ready');

    const chunks = await runWithTenant({ accountId: tenant.accountId }, () =>
      Chunk.find({ sourceId: new Types.ObjectId(sourceId) }).lean(),
    );
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.authoritative).toBe(true);
    expect(chunks[0]?.content).toMatch(/How do refunds work/);
    expect(chunks[0]?.content).toMatch(/Fourteen days/);
  }, 40_000);

  it('I3: a text PDF chunks with page markers; a scanned PDF errors "no text layer"', async () => {
    const store = createS3FileStore();

    const textId = new Types.ObjectId();
    const textKey = fileObjectKey(tenant.accountId, textId.toHexString(), 'handbook.pdf');
    await store.put(textKey, twoPagePdf, 'application/pdf');

    await runWithTenant({ accountId: tenant.accountId }, async () => {
      await Source.create([
        {
          _id: textId,
          botId: new Types.ObjectId(tenant.botId),
          type: 'file',
          title: 'handbook.pdf',
          file: {
            fileKey: textKey,
            filename: 'handbook.pdf',
            mime: 'application/pdf',
            size: twoPagePdf.byteLength,
          },
          status: 'queued',
        },
      ]);
      await enqueue('parse.source', { sourceId: textId.toHexString(), botId: tenant.botId });
    });

    const textSettled = await waitForSource(
      tenant.accountId,
      textId.toHexString(),
      new Set(['ready']),
      30_000,
    );
    expect(textSettled.status).toBe('ready');

    const docs = await runWithTenant({ accountId: tenant.accountId }, () =>
      CrawledDocument.find({ sourceId: textId }).lean(),
    );
    expect(docs).toHaveLength(1);
    expect(docs[0]?.content).toContain('[page 1]');
    expect(docs[0]?.content).toContain('[page 2]');
    expect(docs[0]?.content).toContain('Refund policy');

    const chunks = await runWithTenant({ accountId: tenant.accountId }, () =>
      Chunk.find({ sourceId: textId }).lean(),
    );
    expect(chunks.some((chunk) => chunk.content.includes('[page 1]'))).toBe(true);

    const scannedId = new Types.ObjectId();
    const scannedKey = fileObjectKey(tenant.accountId, scannedId.toHexString(), 'scan.pdf');
    await store.put(scannedKey, scannedPdf, 'application/pdf');

    await runWithTenant({ accountId: tenant.accountId }, async () => {
      await Source.create([
        {
          _id: scannedId,
          botId: new Types.ObjectId(tenant.botId),
          type: 'file',
          title: 'scan.pdf',
          file: {
            fileKey: scannedKey,
            filename: 'scan.pdf',
            mime: 'application/pdf',
            size: scannedPdf.byteLength,
          },
          status: 'queued',
        },
      ]);
      await enqueue('parse.source', { sourceId: scannedId.toHexString(), botId: tenant.botId });
    });

    const scannedSettled = await waitForSource(
      tenant.accountId,
      scannedId.toHexString(),
      new Set(['error']),
      30_000,
    );
    expect(scannedSettled.status).toBe('error');
    expect(scannedSettled.error).toBe('no text layer');
  }, 60_000);

  it('I2: render=true extracts JS-rendered text; render=false falls back when text is thin', async () => {
    const forcedId = await createWebsiteSource(tenant, site.url('/js'), {
      maxPages: 1,
      render: true,
    });
    const forced = await waitForSource(tenant.accountId, forcedId, new Set(['ready']), 60_000);
    expect(forced.status).toBe('ready');
    const forcedDocs = await runWithTenant({ accountId: tenant.accountId }, () =>
      CrawledDocument.find({ sourceId: new Types.ObjectId(forcedId) }).lean(),
    );
    expect(forcedDocs.some((doc) => /refunds and shipping windows/i.test(doc.content))).toBe(true);

    const fallbackId = await createWebsiteSource(tenant, site.url('/js-auto'), {
      maxPages: 1,
      render: false,
    });
    const fallback = await waitForSource(tenant.accountId, fallbackId, new Set(['ready']), 60_000);
    expect(fallback.status).toBe('ready');
    const fallbackDocs = await runWithTenant({ accountId: tenant.accountId }, () =>
      CrawledDocument.find({ sourceId: new Types.ObjectId(fallbackId) }).lean(),
    );
    expect(fallbackDocs.some((doc) => /warranty windows/i.test(doc.content))).toBe(true);
  }, 90_000);

  it('I7: robots disallow is honoured; override requires a verified domain', async () => {
    const privateUrl = site.url('/private');

    const honouredId = await createUrlSource(tenant, privateUrl);
    await waitForSource(tenant.accountId, honouredId, new Set(['ready']), 30_000);
    const honoured = await runWithTenant({ accountId: tenant.accountId }, () =>
      CrawledDocument.find({ sourceId: new Types.ObjectId(honouredId) }).lean(),
    );
    expect(honoured).toHaveLength(0);

    setDomainVerifier(() => Promise.resolve(false));
    const deniedId = await createUrlSource(tenant, privateUrl, { respectRobots: false });
    await waitForSource(tenant.accountId, deniedId, new Set(['ready']), 30_000);
    const denied = await runWithTenant({ accountId: tenant.accountId }, () =>
      CrawledDocument.find({ sourceId: new Types.ObjectId(deniedId) }).lean(),
    );
    expect(denied).toHaveLength(0);

    setDomainVerifier(() => Promise.resolve(true));
    const allowedId = await createUrlSource(tenant, privateUrl, { respectRobots: false });
    await waitForSource(tenant.accountId, allowedId, new Set(['ready']), 30_000);
    const allowed = await runWithTenant({ accountId: tenant.accountId }, () =>
      CrawledDocument.find({ sourceId: new Types.ObjectId(allowedId) }).lean(),
    );
    expect(allowed.some((doc) => /never be ingested/i.test(doc.content ?? ''))).toBe(true);
  }, 60_000);

  it('I5: a re-crawl of three changed pages re-embeds exactly those three', async () => {
    site.publishPages(10);
    const sourceId = await createWebsiteSource(tenant, site.url('/p/1'), { maxPages: 10 });
    await waitForSource(tenant.accountId, sourceId, new Set(['ready']), 60_000);

    embedCalls = 0;
    site.setHtml('/p/2', pageHtml(2, 'CHANGED-A'));
    site.setHtml('/p/5', pageHtml(5, 'CHANGED-B'));
    site.setHtml('/p/9', pageHtml(9, 'CHANGED-C'));

    await runWithTenant({ accountId: tenant.accountId }, async () => {
      await Source.updateOne({ _id: new Types.ObjectId(sourceId) }, { $set: { status: 'queued' } });
      await enqueue('source.ingest', { sourceId, botId: tenant.botId, resync: true });
    });

    await waitForSource(tenant.accountId, sourceId, new Set(['ready']), 60_000);
    expect(embedCalls).toBe(3);
  }, 90_000);

  it('I1: a 1,000-page sitemap site reaches ready with ≥ 95% parsed and no hash duplicates', async () => {
    const PAGE_COUNT = 1000;
    site.publishPages(PAGE_COUNT);
    const sourceId = await createWebsiteSource(tenant, site.url('/p/1'), { maxPages: PAGE_COUNT });
    const settled = await waitForSource(tenant.accountId, sourceId, new Set(['ready']), 180_000);
    expect(settled.status).toBe('ready');

    const documents = await runWithTenant({ accountId: tenant.accountId }, () =>
      CrawledDocument.find({ sourceId: new Types.ObjectId(sourceId) }).lean(),
    );

    expect(documents.length).toBeGreaterThanOrEqual(Math.ceil(PAGE_COUNT * 0.95));
    const hashes = documents.map((doc) => doc.hash);
    expect(new Set(hashes).size).toBe(hashes.length);

    const parsed = documents.filter((doc) => doc.status === 'embedded' || doc.status === 'parsed');
    expect(parsed.length / documents.length).toBeGreaterThanOrEqual(0.95);

    for (const doc of documents) {
      expect(doc.status).toMatch(/^(pending|parsed|embedded|error|skipped)$/);
    }
  }, 180_000);

  it('I6: deleting a source removes Mongo docs/chunks and Qdrant points', async () => {
    const sourceId = await runWithTenant({ accountId: tenant.accountId }, async () => {
      const [source] = await Source.create([
        {
          botId: new Types.ObjectId(tenant.botId),
          type: 'text',
          title: 'To delete',
          text: 'This document exists only so I6 can prove it disappears after purge.',
          status: 'queued',
        },
      ]);
      const id = source!._id.toHexString();
      await enqueue('parse.source', { sourceId: id, botId: tenant.botId });
      return id;
    });

    await waitForSource(tenant.accountId, sourceId, new Set(['ready']), 30_000);

    const before = await runWithTenant({ accountId: tenant.accountId }, () =>
      Chunk.countDocuments({ sourceId: new Types.ObjectId(sourceId) }),
    );
    expect(before).toBeGreaterThan(0);

    const versionBefore = await runWithTenant({ accountId: tenant.accountId }, async () => {
      const bot = await Bot.findOne({ _id: new Types.ObjectId(tenant.botId) }).lean();
      return bot?.contentVersion ?? 0;
    });

    await runWithTenant({ accountId: tenant.accountId }, async () => {
      await Source.findOneAndDelete({ _id: new Types.ObjectId(sourceId) });
      await enqueue('purge.source', { sourceId, botId: tenant.botId });
    });

    const deadline = Date.now() + 20_000;
    let remaining = 1;
    while (Date.now() < deadline) {
      remaining = await runWithTenant({ accountId: tenant.accountId }, async () => {
        const docs = await CrawledDocument.countDocuments({
          sourceId: new Types.ObjectId(sourceId),
        });
        const chunks = await Chunk.countDocuments({ sourceId: new Types.ObjectId(sourceId) });
        return docs + chunks;
      });
      if (remaining === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(remaining).toBe(0);

    // Removing content invalidates cached answers exactly as adding it does (docs/06 § Cache).
    const versionAfter = await runWithTenant({ accountId: tenant.accountId }, async () => {
      const bot = await Bot.findOne({ _id: new Types.ObjectId(tenant.botId) }).lean();
      return bot?.contentVersion ?? 0;
    });
    expect(versionAfter).toBeGreaterThan(versionBefore);

    await ensureCollection(DIM);
    const points = await qdrant().scroll(collectionForDim(DIM), {
      filter: { must: [{ key: 'sourceId', match: { value: sourceId } }] },
      limit: 10,
      with_payload: false,
      with_vector: false,
    });
    expect(points.points).toHaveLength(0);
  }, 40_000);
});
