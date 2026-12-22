/**
 * Shared scaffolding for the I1–I7 ingestion suite: a tenant, in-process BullMQ workers,
 * and a wait that polls the source until it settles.
 */
import { randomUUID } from 'node:crypto';

import { enqueue } from '@chatninja/core';
import { Account, Bot, Source, runAsSystem, runWithTenant } from '@chatninja/db';
import { TIER_LIMITS } from '@chatninja/shared';
import { Types } from 'mongoose';

export interface IngestTenant {
  accountId: string;
  botId: string;
}

export async function seedIngestTenant(): Promise<IngestTenant> {
  const accountId = new Types.ObjectId();
  const botId = new Types.ObjectId();
  const slug = `ing-${randomUUID().slice(0, 8)}`;

  await runAsSystem('test: ingest tenant', async () => {
    await Account.create([
      {
        _id: accountId,
        accountId,
        name: 'Ingest',
        slug,
        ownerUserId: new Types.ObjectId(),
        tier: 'pro',
        limits: TIER_LIMITS.pro,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    await Bot.create([
      {
        _id: botId,
        accountId,
        name: 'Ingest bot',
        aiEnabled: true,
        slug: `bot-${slug}`,
        status: 'published',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
  });

  return { accountId: accountId.toHexString(), botId: botId.toHexString() };
}

export type { CloseableWorker } from '../../../apps/worker/src/lib/testWorkers';
export {
  closeFetchers,
  createFetchers,
  DomainLimiter,
  installStorage,
  setDomainVerifier,
  setEmbeddingGateway,
  setFetchers,
  startIngestWorkers,
  stopWorkers,
} from '../../../apps/worker/src/lib/testWorkers';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitForSource(
  accountId: string,
  sourceId: string,
  settle: ReadonlySet<string> = new Set(['ready', 'error', 'paused']),
  timeoutMs = 120_000,
): Promise<{
  status: string;
  error: string | null;
  pages: number;
  pagesTotal: number;
  chunks: number;
}> {
  const start = Date.now();
  let last: {
    status: string;
    error: string | null;
    pages: number;
    pagesTotal: number;
    chunks: number;
  } | null = null;

  while (Date.now() - start < timeoutMs) {
    last = await runWithTenant({ accountId }, async () => {
      const row = await Source.findById(sourceId).lean();
      if (!row) return null;
      return {
        status: row.status,
        error: row.error ?? null,
        pages: row.pages,
        pagesTotal: row.pagesTotal,
        chunks: row.chunks,
      };
    });
    if (last && settle.has(last.status)) return last;
    await sleep(100);
  }

  throw new Error(
    `source ${sourceId} did not settle (last status=${last?.status ?? 'missing'} error=${last?.error ?? ''})`,
  );
}

export async function createWebsiteSource(
  tenant: IngestTenant,
  startUrl: string,
  options: { maxPages?: number; render?: boolean; respectRobots?: boolean } = {},
): Promise<string> {
  return runWithTenant({ accountId: tenant.accountId }, async () => {
    const [source] = await Source.create([
      {
        botId: new Types.ObjectId(tenant.botId),
        type: 'website',
        title: startUrl,
        website: {
          startUrl,
          includePatterns: [],
          excludePatterns: [],
          render: options.render ?? false,
          respectRobots: options.respectRobots ?? true,
          maxPages: options.maxPages ?? 100,
        },
        status: 'queued',
      },
    ]);
    const sourceId = source!._id.toHexString();
    await enqueue('source.ingest', { sourceId, botId: tenant.botId, resync: false });
    return sourceId;
  });
}

export async function createUrlSource(
  tenant: IngestTenant,
  url: string,
  options: { respectRobots?: boolean; render?: boolean } = {},
): Promise<string> {
  return runWithTenant({ accountId: tenant.accountId }, async () => {
    const [source] = await Source.create([
      {
        botId: new Types.ObjectId(tenant.botId),
        type: 'url',
        title: url,
        url,
        website: {
          startUrl: url,
          includePatterns: [],
          excludePatterns: [],
          render: options.render ?? false,
          respectRobots: options.respectRobots ?? true,
          maxPages: 1,
        },
        status: 'queued',
      },
    ]);
    const sourceId = source!._id.toHexString();
    await enqueue('source.ingest', { sourceId, botId: tenant.botId, resync: false });
    return sourceId;
  });
}
