/**
 * The two crawl processors: `source.ingest` (discovery) and `crawl.page` (one page).
 *
 * docs/05-ingestion.md § Pipeline splits ingestion into per-unit jobs so "a failure retries
 * only the unit that failed: one bad page must not re-crawl a thousand good ones" — which is
 * also why the BFS frontier lives in Redis rather than in a single long-running job. Each
 * page job discovers its own links and enqueues them, so the crawl is a wavefront of small
 * jobs that BullMQ can retry, pause and spread across worker processes.
 *
 * Both processors are wrapped in `defineProcessor`, which is the only place a job enters a
 * tenant context. Every model call below therefore runs scoped to the job's account, and the
 * tenancy plugin throws rather than leaking if that ever stops being true.
 *
 * Bookkeeping keys (docs/04 § Redis keys names the durable families; these are ephemeral
 * crawl state, expired 24 h after the crawl that created them):
 *   crawl:{sourceId}:state → the crawl's frozen config, read once per page job
 *   crawl:{sourceId}:seen  → URLs admitted to the frontier; doubles as the page budget
 *   crawl:{sourceId}:done  → URLs that reached a terminal outcome; drained set = crawl over
 */
import { audit, enqueue, redis, verifyDomainOwnership } from '@chatninja/core';
import { Account, Chunk, CrawledDocument, Source } from '@chatninja/db';
import type { JobPayload, Logger } from '@chatninja/shared';
import { Types } from 'mongoose';

import { defineProcessor } from '../../lib/defineProcessor';

import { contentHash, extractFromHtml, extractPdf, renderDecision } from './extract';
import { createFetchers, type FetcherPair } from './fetcher';
import {
  ALLOW_ALL,
  isUrlAllowedByRobots,
  parseRobots,
  robotsPolicy,
  robotsUrlFor,
  type RobotsRules,
} from './robots';
import { discoverSitemapEntries, sitemapRoots } from './sitemap';
import { contentKindOf, extractLinks, isInScope, normalizeUrl } from './urls';

export * from './extract';
export * from './fetcher';
export * from './robots';
export * from './sitemap';
export * from './urls';

/** Crawl state outlives no crawl: a stalled run must not pin Redis memory forever. */
const STATE_TTL_SECONDS = 24 * 60 * 60;

/** How deep the BFS follows links. Sitemaps, not depth, are the primary discovery path. */
const MAX_LINK_DEPTH = 8;

interface CrawlState {
  startUrl: string;
  includePatterns: string[];
  excludePatterns: string[];
  render: boolean;
  budget: number;
  /** Empty when robots placed no constraint on us, or when a verified override applies. */
  robotsTxt: string;
  botId: string;
  /**
   * URLs admitted before any page job ran. finishUrl compares `done` to this, not to
   * the live `seen` set: page jobs run on the same queue while ingest is still
   * enqueueing, and a `seen` of 0 (key not yet visible, or already deleted) would
   * complete the crawl after the first page.
   */
  expected?: number;
}

const stateKey = (sourceId: string) => `crawl:${sourceId}:state`;
const seenKey = (sourceId: string) => `crawl:${sourceId}:seen`;
const doneKey = (sourceId: string) => `crawl:${sourceId}:done`;
const expectedKey = (sourceId: string) => `crawl:${sourceId}:expected`;

/**
 * Domain ownership, for docs/05 acceptance I7: a `respectRobots: false` override is honoured
 * only on a domain the account proved it owns (DNS TXT or meta tag).
 *
 * Default implementation is DNS TXT `_chatninja-verify.{host}` or a
 * `<meta name="chatninja-verify">` tag on the origin (packages/core/src/domain/verify.ts).
 * Tests inject a stub via `setDomainVerifier`.
 */
export type DomainVerifier = (accountId: string, url: string) => Promise<boolean>;

let domainVerifier: DomainVerifier = verifyDomainOwnership;

export function setDomainVerifier(verifier?: DomainVerifier): void {
  domainVerifier = verifier ?? verifyDomainOwnership;
}

/**
 * The transports the processors use. Overridable so an integration test can drive the crawl
 * against a fixture server, and so docs/05 § BYO crawler can swap `renderer` for Firecrawl
 * or Apify once an account's crawler key is resolvable.
 */
let fetchers: FetcherPair | undefined;

export function setFetchers(pair: FetcherPair): void {
  fetchers = pair;
}

function currentFetchers(): FetcherPair {
  fetchers ??= createFetchers();
  return fetchers;
}

export async function closeFetchers(): Promise<void> {
  if (!fetchers) return;
  await Promise.all([fetchers.plain.close(), fetchers.renderer.close()]);
  fetchers = undefined;
}

/**
 * `source.ingest` — discovery.
 *
 * Fetches robots.txt, walks the sitemap (including nested indexes), applies the tier's page
 * budget, and seeds the frontier with `crawl.page` jobs. It deliberately fetches no page
 * content itself: discovery failing should not cost a re-fetch of pages that already worked.
 */
export const ingestSourceProcessor = defineProcessor('source.ingest', async ({ data, log }) => {
  const source = await Source.findById(data.sourceId);
  if (!source) throw new Error(`Source ${data.sourceId} not found`);
  if (source.type !== 'website' && source.type !== 'url') {
    // parse.source owns files, text and Q&A; this queue only handles fetched pages.
    return { skipped: true, reason: `source type ${source.type} is not crawled` };
  }

  const config = source.website;
  const rawStart = source.type === 'url' ? (source.url ?? '') : (config?.startUrl ?? '');
  const startUrl = normalizeUrl(rawStart);
  if (startUrl === undefined) {
    await failSource(source._id, `"${rawStart}" is not a crawlable http(s) URL`);
    return { skipped: true, reason: 'invalid start url' };
  }

  const botId = source.botId.toHexString();
  // A `url` source is a single page by definition; a website crawl is capped by its own
  // setting and then again by what the tier has left (docs/05 § Fair use).
  const requested = source.type === 'url' ? 1 : (config?.maxPages ?? 100);
  const budget = await pageBudget(data.accountId, botId, source._id, requested);

  if (budget <= 0) {
    // docs/05 § Fair use and docs/02 § Commercial: at 100% the crawl stops with a clear
    // message and an upgrade CTA. Existing content stays live, so this is `paused`, not
    // `error`, and nothing already published is touched.
    await Source.updateOne(
      { _id: source._id },
      {
        $set: {
          status: 'paused',
          error:
            'Page limit reached for this bot. Existing content stays live; upgrade your plan to crawl more pages.',
        },
      },
    );
    return { skipped: true, reason: 'fair-use page budget exhausted' };
  }

  const policy = robotsPolicy({
    respectRobots: config?.respectRobots ?? true,
    domainVerified: await domainVerifier(data.accountId, startUrl),
  });
  const robotsTxt = policy.obey ? await loadRobotsTxt(startUrl) : '';
  const robots = robotsTxt === '' ? ALLOW_ALL : parseRobots(robotsTxt);
  if (policy.reason === 'override-denied-unverified') {
    log.warn({ startUrl }, 'robots override ignored: domain ownership is not verified');
  }

  const state: CrawlState = {
    startUrl,
    includePatterns: [...(config?.includePatterns ?? [])],
    excludePatterns: [...(config?.excludePatterns ?? [])],
    render: config?.render ?? false,
    budget,
    robotsTxt,
    botId,
  };
  const client = redis();
  await client.del(seenKey(data.sourceId), doneKey(data.sourceId), expectedKey(data.sourceId));
  await client.set(stateKey(data.sourceId), JSON.stringify(state), 'EX', STATE_TTL_SECONDS);

  const seeds = [startUrl];
  if (source.type === 'website') {
    const entries = await discoverSitemapEntries(
      sitemapRoots(startUrl, robots.sitemaps),
      (url) => loadSitemap(url),
      { maxEntries: budget },
    );
    seeds.push(...entries.map((entry) => entry.url));
  }

  const admitted: string[] = [];
  for (const url of seeds) {
    if (await admit(data.sourceId, url, state, robots)) admitted.push(url);
  }

  if (admitted.length === 0) {
    // A start URL that robots disallows (I7) would otherwise sit at `crawling` forever:
    // no page job ever runs, so finishUrl never settles the source.
    await Source.updateOne(
      { _id: source._id },
      {
        $set: {
          status: 'ready',
          error: null,
          pages: 0,
          pagesTotal: 0,
          lastSyncedAt: new Date(),
        },
      },
    );
    log.info({ startUrl, budget, robots: policy.reason }, 'crawl admitted nothing');
    return { seeds: 0, budget, robots: policy.reason };
  }

  state.expected = admitted.length;
  await client.set(stateKey(data.sourceId), JSON.stringify(state), 'EX', STATE_TTL_SECONDS);
  await client.set(expectedKey(data.sourceId), String(admitted.length), 'EX', STATE_TTL_SECONDS);

  await Source.updateOne(
    { _id: source._id },
    { $set: { status: 'crawling', error: null, pages: 0, pagesTotal: admitted.length } },
  );

  for (const url of admitted) {
    await enqueue('crawl.page', {
      accountId: data.accountId,
      sourceId: data.sourceId,
      botId,
      url,
      depth: 0,
      render: state.render,
    });
  }

  log.info(
    { startUrl, seeds: admitted.length, budget, robots: policy.reason },
    'crawl discovery complete',
  );
  return { seeds: admitted.length, budget, robots: policy.reason };
});

/**
 * `crawl.page` — fetch, extract, persist and expand one page.
 *
 * The page's own links are the BFS: a page that yields new in-scope URLs enqueues them as
 * further `crawl.page` jobs, bounded by the frontier set and the budget claimed in `admit`.
 */
export const crawlPageProcessor = defineProcessor('crawl.page', async ({ data, job, log }) => {
  const state = await loadState(data.sourceId);
  if (!state) {
    // The crawl's state expired or the source was deleted: this job is from a run that is
    // over, and fetching the page would spend a request on nothing.
    return { skipped: true, reason: 'crawl state gone' };
  }

  const robots = state.robotsTxt === '' ? ALLOW_ALL : parseRobots(state.robotsTxt);
  try {
    const outcome = await crawlOnePage(data, state, robots, log);
    return outcome;
  } catch (error) {
    // BullMQ will retry; only the last attempt ends this URL, or a transient 502 would end
    // the whole crawl early by draining the frontier before the retries have run.
    const attempts = job.opts.attempts ?? 3;
    if (job.attemptsMade + 1 >= attempts) await finishUrl(data, state);
    throw error;
  }
});

type PageJob = JobPayload<'crawl.page'>;

async function crawlOnePage(
  data: PageJob,
  state: CrawlState,
  robots: RobotsRules,
  log: Logger,
): Promise<unknown> {
  const { plain, renderer } = currentFetchers();

  if (!isUrlAllowedByRobots(robots, data.url)) {
    await finishUrl(data, state);
    return { skipped: true, reason: 'robots disallow' };
  }

  const existing = await CrawledDocument.findOne({
    sourceId: new Types.ObjectId(data.sourceId),
    urlOrName: data.url,
  });

  let response = await plain.fetch({
    url: data.url,
    ...(existing?.etag ? { etag: existing.etag } : {}),
    ...(existing?.lastModified ? { lastModified: existing.lastModified } : {}),
  });

  // docs/05 § Change detection: an unchanged page costs one conditional request and no
  // embedding at all. This is what makes I5 hold — three changed pages, three re-embeds.
  if (response.notModified) {
    await finishUrl(data, state);
    return { url: data.url, unchanged: true };
  }

  if (response.status === 404 || response.status === 410) {
    const missing = await recordMissing(existing?._id);
    await finishUrl(data, state);
    return { url: data.url, missing };
  }

  if (response.status >= 400) {
    throw new Error(`GET ${data.url} returned ${response.status}`);
  }

  const kind = contentKindOf(response.url, response.contentType);
  if (kind === 'skip') {
    await finishUrl(data, state);
    return { url: data.url, skipped: true, reason: `content-type ${response.contentType ?? '?'}` };
  }

  let page =
    kind === 'pdf'
      ? await extractPdf(response.bytes ?? new Uint8Array(), data.url)
      : extractFromHtml(response.body, response.url);
  let html = kind === 'pdf' ? '' : response.body;

  if (kind === 'html') {
    // docs/05 and acceptance I2: render when asked, and when a plain fetch produced under
    // 200 characters — the signature of a client-rendered shell.
    const decision = renderDecision(page.text, data.render || state.render);
    if (decision.render) {
      response = await renderer.fetch({ url: data.url });
      html = response.body;
      page = extractFromHtml(response.body, response.url);
      log.info({ url: data.url, reason: decision.reason }, 'rendered with headless browser');
    }
  }

  const hash = contentHash(page.text);

  // docs/05 § Dedupe: the same normalised text already stored for this bot is the same
  // content served under two URLs (trailing slash, index.html, a print view). Storing it
  // twice would put two identical chunks in front of every answer.
  const duplicate = await CrawledDocument.findOne({
    botId: new Types.ObjectId(data.botId),
    hash,
  });
  if (duplicate && (!existing || !duplicate._id.equals(existing._id))) {
    await finishUrl(data, state);
    return { url: data.url, duplicateOf: duplicate.urlOrName };
  }

  const unchanged = existing?.hash === hash;
  const document = await CrawledDocument.findOneAndUpdate(
    { sourceId: new Types.ObjectId(data.sourceId), urlOrName: data.url },
    {
      $set: {
        botId: new Types.ObjectId(data.botId),
        urlOrName: data.url,
        title: page.title ?? null,
        lang: page.lang ?? null,
        hash,
        content: page.markdown,
        characters: page.markdown.length,
        status: unchanged ? (existing?.status ?? 'pending') : 'pending',
        error: null,
        etag: response.etag ?? null,
        lastModified: response.lastModified ?? null,
        missingCount: 0,
        fetchedAt: new Date(),
      },
    },
    { upsert: true, new: true },
  );

  await Source.updateOne(
    { _id: new Types.ObjectId(data.sourceId) },
    { $inc: { pages: 1, characters: unchanged ? 0 : page.markdown.length } },
  );

  if (!unchanged && document) {
    await enqueue('embed.document', {
      accountId: data.accountId,
      sourceId: data.sourceId,
      botId: data.botId,
      documentId: document._id.toHexString(),
    });
  }

  let discovered = 0;
  if (kind === 'html' && data.depth < MAX_LINK_DEPTH) {
    for (const link of extractLinks(html, response.url)) {
      if (!isUrlAllowedByRobots(robots, link)) continue;
      if (!(await admit(data.sourceId, link, state, robots))) continue;
      discovered += 1;
      await enqueue('crawl.page', {
        accountId: data.accountId,
        sourceId: data.sourceId,
        botId: data.botId,
        url: link,
        depth: data.depth + 1,
        render: state.render,
      });
    }
    if (discovered > 0) {
      await Source.updateOne(
        { _id: new Types.ObjectId(data.sourceId) },
        { $inc: { pagesTotal: discovered } },
      );
    }
  }

  await finishUrl(data, state);
  return { url: data.url, unchanged, discovered, via: response.via };
}

/**
 * Claims a URL for the frontier: in scope, allowed by robots, not already seen, and within
 * the page budget.
 *
 * The budget is enforced by the size of the `seen` set rather than by a separate counter, so
 * "how many pages have we committed to" and "which pages have we committed to" cannot
 * disagree — and two page jobs discovering the same link concurrently claim it once, because
 * SADD is atomic.
 */
async function admit(
  sourceId: string,
  url: string,
  state: CrawlState,
  robots: RobotsRules,
): Promise<boolean> {
  if (!isInScope(url, state)) return false;
  if (!isUrlAllowedByRobots(robots, url)) return false;

  const client = redis();
  const key = seenKey(sourceId);
  if ((await client.scard(key)) >= state.budget) return false;
  const added = await client.sadd(key, url);
  await client.expire(key, STATE_TTL_SECONDS);
  return added === 1;
}

/**
 * Marks a URL terminal and, when the frontier has drained, hands the source to the embed
 * stage. Completion is "every admitted URL is done", which survives out-of-order and
 * retried jobs in a way a countdown does not.
 */
async function finishUrl(data: PageJob, state: CrawlState): Promise<void> {
  const client = redis();
  await client.sadd(doneKey(data.sourceId), data.url);
  await client.expire(doneKey(data.sourceId), STATE_TTL_SECONDS);

  const latest = (await loadState(data.sourceId)) ?? state;
  const [seen, done, expectedRaw] = await Promise.all([
    client.scard(seenKey(data.sourceId)),
    client.scard(doneKey(data.sourceId)),
    client.get(expectedKey(data.sourceId)),
  ]);
  const expected = Number(expectedRaw ?? latest.expected ?? 0);
  // `seen === 0` means the frontier key is gone — completing now would mark a
  // 1,000-page crawl ready after the first in-flight page (I1). BFS can grow
  // `seen` past the seed count, so the live set wins when it is larger.
  if (expected < 1 || seen === 0 || done < Math.max(expected, seen)) return;

  // If every page was unchanged, skipped or duplicated, nothing is waiting on embed — the
  // source is already answerable. Setting `embedding` here would leave it stuck: I5's
  // re-crawl of three pages would never return to `ready` after the other 997 304s.
  const outstanding = await CrawledDocument.countDocuments({
    sourceId: new Types.ObjectId(data.sourceId),
    status: { $in: ['pending', 'parsed'] },
  });

  await Source.updateOne(
    { _id: new Types.ObjectId(data.sourceId) },
    {
      $set: {
        status: outstanding === 0 ? 'ready' : 'embedding',
        lastSyncedAt: new Date(),
      },
    },
  );
  await client.del(
    stateKey(data.sourceId),
    seenKey(data.sourceId),
    doneKey(data.sourceId),
    expectedKey(data.sourceId),
  );

  await audit({
    entity: 'source',
    entityId: data.sourceId,
    action: 'source.crawled',
    after: { pages: seen, startUrl: state.startUrl },
    actor: { type: 'system', id: 'crawl.page' },
  });
}

/**
 * docs/05 § Change detection: "delete documents that 404 twice."
 *
 * Twice, not once, because a single 404 is as likely to be a deploy in progress or a CDN
 * purge as a deleted page, and dropping a document costs a re-embed to get back.
 */
async function recordMissing(documentId?: Types.ObjectId): Promise<string> {
  if (!documentId) return 'never-stored';

  const updated = await CrawledDocument.findOneAndUpdate(
    { _id: documentId },
    { $inc: { missingCount: 1 }, $set: { status: 'error', error: 'not found (404)' } },
    { new: true },
  );
  if (!updated || updated.missingCount < 2) return 'first-404';

  await CrawledDocument.deleteOne({ _id: documentId });
  // Its chunks go with it, or a deleted page keeps answering questions about itself. The
  // now-orphaned Qdrant points are removed by the nightly reconciliation docs/04 § Qdrant
  // describes — deleting them here would need the vector client in the crawl path for a case
  // that reconciliation already repairs.
  await Chunk.deleteMany({ documentId });
  return 'deleted-after-two-404s';
}

/**
 * Pages this crawl may still take: the source's own cap, bounded by what the tier has left
 * across the bot (docs/05 § Fair use, docs/02 § Commercial).
 */
async function pageBudget(
  accountId: string,
  botId: string,
  sourceId: Types.ObjectId,
  requested: number,
): Promise<number> {
  const account = await Account.findById(accountId).select({ limits: 1 }).lean();
  const limit = account?.limits?.pagesPerBot ?? 0;
  if (limit <= 0) return requested;

  const siblings = await Source.find({ botId: new Types.ObjectId(botId) })
    .select({ pages: 1 })
    .lean();
  // This source's own pages are about to be recounted, so they are not spent budget.
  const used = siblings
    .filter((row) => !row._id.equals(sourceId))
    .reduce((total, row) => total + (row.pages ?? 0), 0);

  return Math.max(0, Math.min(requested, limit - used));
}

async function failSource(sourceId: Types.ObjectId, message: string): Promise<void> {
  await Source.updateOne({ _id: sourceId }, { $set: { status: 'error', error: message } });
}

async function loadState(sourceId: string): Promise<CrawlState | undefined> {
  const raw = await redis().get(stateKey(sourceId));
  if (raw === null) return undefined;
  return JSON.parse(raw) as CrawlState;
}

/** A missing or unreadable robots.txt constrains nothing, which is what the RFC says too. */
async function loadRobotsTxt(startUrl: string): Promise<string> {
  try {
    const response = await currentFetchers().plain.fetch({ url: robotsUrlFor(startUrl) });
    return response.status === 200 ? response.body : '';
  } catch {
    return '';
  }
}

async function loadSitemap(url: string): Promise<string | undefined> {
  try {
    const response = await currentFetchers().plain.fetch({ url });
    return response.status === 200 ? response.body : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What the `crawl` queue's registry entry should dispatch to. Wiring this into
 * apps/worker/src/processors/index.ts is the integrator's step; the mapping is kept here so
 * the registry only has to name it.
 */
export const CRAWL_PROCESSORS = {
  'source.ingest': ingestSourceProcessor,
  'crawl.page': crawlPageProcessor,
} as const;
