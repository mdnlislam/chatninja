/**
 * The `Fetcher` adapter and its two built-in implementations.
 *
 * docs/05-ingestion.md § Website crawler: "plain `undici` first; if `render` or the page has
 * < 200 chars of text, retry with Playwright (networkidle, 15 s timeout, block images/fonts).
 * Concurrency 4 per domain, 1 req/s politeness, UA `ChatNinjaBot/1.0 (+https://chatninja.ai/bot)`."
 * And § BYO crawler: "if account has a Firecrawl or Apify key, use their scrape API instead
 * of Playwright (adapter interface `Fetcher`)."
 *
 * That last sentence is why this interface exists at all, and why it is shaped around a
 * *response* rather than around a browser: Firecrawl and Apify return HTML and a status, not
 * a page handle, so anything Playwright-specific leaking into the interface would make the
 * BYO adapters impossible to write without changing the crawler.
 *
 * The politeness limiter lives here rather than in the processor because it must bind the
 * transport: two `crawl.page` jobs for the same host run in different BullMQ slots, and the
 * only place both of them pass through is the fetcher.
 */
import { assertPublicUrl, guardedLookup } from '@chatninja/shared';
import type { Browser } from 'playwright';
import type { Dispatcher } from 'undici';

import { USER_AGENT } from './robots';
import { contentKindOf, domainKey } from './urls';

/** docs/05 § Website crawler. */
export const FETCH_TIMEOUT_MS = 15_000;
export const PER_DOMAIN_CONCURRENCY = 4;
export const MIN_REQUEST_INTERVAL_MS = 1_000;

/**
 * A page we refuse to hold in memory. Well past any real HTML document, well under the
 * 20 MB upload ceiling docs/02 § Privacy and abuse sets for files, because a crawler
 * streaming a 500 MB "page" is a denial of service on ourselves.
 */
export const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

export interface FetchRequest {
  url: string;
  /** Conditional request validators from the stored document (docs/05 § Change detection). */
  etag?: string | undefined;
  lastModified?: string | undefined;
  timeoutMs?: number | undefined;
}

export interface FetchResponse {
  /** The URL the content actually came from, after redirects. */
  url: string;
  status: number;
  /** True for a 304: the stored document is still current and must not be re-embedded. */
  notModified: boolean;
  contentType?: string | undefined;
  etag?: string | undefined;
  lastModified?: string | undefined;
  /** Decoded text for HTML; empty for a 304 or a binary. */
  body: string;
  /** Raw bytes, present only when the response is a PDF. */
  bytes?: Uint8Array | undefined;
  /** Which adapter produced this, for the per-page crawl log. */
  via: string;
}

/**
 * The seam docs/05 § BYO crawler names. A Firecrawl or Apify adapter implements this and
 * drops into the crawl processor with no other change.
 */
export interface Fetcher {
  readonly name: string;
  fetch(request: FetchRequest): Promise<FetchResponse>;
  /** Release transport resources (a browser, a pool). Safe to call more than once. */
  close(): Promise<void>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface Slot {
  active: number;
  nextAllowedAt: number;
  waiting: (() => void)[];
}

/**
 * Per-domain concurrency and rate limiting.
 *
 * Both halves matter and they are not the same constraint: concurrency 4 bounds how much of
 * a site's capacity we occupy at once, 1 req/s bounds how fast we consume it. A crawler that
 * honours only the first still bursts 4 requests every few milliseconds.
 */
export class DomainLimiter {
  private readonly slots = new Map<string, Slot>();

  constructor(
    private readonly concurrency: number = PER_DOMAIN_CONCURRENCY,
    private readonly minIntervalMs: number = MIN_REQUEST_INTERVAL_MS,
  ) {}

  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const slot = this.slotFor(key);

    while (slot.active >= this.concurrency) {
      await new Promise<void>((resolve) => slot.waiting.push(resolve));
    }
    slot.active += 1;

    try {
      // Claim this request's departure time BEFORE waiting for it. Reserving after the sleep
      // would let four concurrent callers all read the same `nextAllowedAt`, wait the same
      // interval, and then fire together — the exact burst the 1 req/s rule exists to prevent.
      const startAt = Math.max(Date.now(), slot.nextAllowedAt);
      slot.nextAllowedAt = startAt + this.minIntervalMs;

      const wait = startAt - Date.now();
      if (wait > 0) await sleep(wait);
      return await task();
    } finally {
      slot.active -= 1;
      slot.waiting.shift()?.();
    }
  }

  /** Honour a site's `Crawl-delay` when it asks for more than our default. */
  setMinInterval(key: string, ms: number): void {
    if (ms <= this.minIntervalMs) return;
    const slot = this.slotFor(key);
    slot.nextAllowedAt = Math.max(slot.nextAllowedAt, Date.now() + ms);
  }

  private slotFor(key: string): Slot {
    let slot = this.slots.get(key);
    if (!slot) {
      slot = { active: 0, nextAllowedAt: 0, waiting: [] };
      this.slots.set(key, slot);
    }
    return slot;
  }
}

function conditionalHeaders(request: FetchRequest): Record<string, string> {
  const headers: Record<string, string> = {
    'user-agent': USER_AGENT,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf;q=0.8,*/*;q=0.5',
    'accept-language': '*',
  };
  // docs/05 § Change detection: a re-crawl that gets a 304 costs one round trip and no
  // embedding, which is what keeps scheduled re-crawls cheap enough to offer at all.
  if (request.etag !== undefined && request.etag !== '') headers['if-none-match'] = request.etag;
  if (request.lastModified !== undefined && request.lastModified !== '') {
    headers['if-modified-since'] = request.lastModified;
  }
  return headers;
}

const firstHeader = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

/**
 * The URL the body actually came from. The redirect interceptor records the chain on the
 * response context; the last hop is what relative links on the page resolve against, so a
 * site that redirects `/docs` to `/docs/v2/` does not produce a frontier of broken URLs.
 */
function finalUrl(requested: string, context: object | undefined): string {
  const history = (context as { history?: URL[] } | undefined)?.history;
  return history?.at(-1)?.toString() ?? requested;
}

/**
 * The default transport: one HTTP request, no JavaScript.
 *
 * This handles the overwhelming majority of pages, which is the point — a browser per page
 * would make a 1,000-page crawl (acceptance I1) cost hours of CPU instead of minutes.
 */
export class UndiciFetcher implements Fetcher {
  readonly name = 'undici';
  private dispatcher: Dispatcher | undefined;

  constructor(private readonly limiter: DomainLimiter = new DomainLimiter()) {}

  /**
   * undici v8 handles redirects through an interceptor rather than a request option, and
   * the agent is built once: a fresh pool per request would defeat keep-alive and make the
   * politeness interval the only thing standing between us and a new TCP handshake per page.
   */
  private async agent(): Promise<Dispatcher> {
    if (this.dispatcher) return this.dispatcher;
    const { Agent, interceptors } = await import('undici');
    // `connect.lookup` is the SSRF gate: every connection, including each redirect hop,
    // resolves through it and is refused if the address is not public (docs/16).
    this.dispatcher = new Agent({
      connections: PER_DOMAIN_CONCURRENCY,
      connect: { lookup: guardedLookup },
    }).compose(interceptors.redirect({ maxRedirections: 5 }));
    return this.dispatcher;
  }

  async fetch(request: FetchRequest): Promise<FetchResponse> {
    const { request: undiciRequest } = await import('undici');
    const dispatcher = await this.agent();

    return this.limiter.run(domainKey(request.url), async () => {
      const response = await undiciRequest(request.url, {
        method: 'GET',
        headers: conditionalHeaders(request),
        dispatcher,
        headersTimeout: request.timeoutMs ?? FETCH_TIMEOUT_MS,
        bodyTimeout: request.timeoutMs ?? FETCH_TIMEOUT_MS,
      });

      const contentType = firstHeader(response.headers['content-type']);
      const etag = firstHeader(response.headers['etag']);
      const lastModified = firstHeader(response.headers['last-modified']);
      const base: FetchResponse = {
        url: finalUrl(request.url, response.context),
        status: response.statusCode,
        notModified: response.statusCode === 304,
        body: '',
        via: this.name,
        ...(contentType === undefined ? {} : { contentType }),
        ...(etag === undefined ? {} : { etag }),
        ...(lastModified === undefined ? {} : { lastModified }),
      };

      if (response.statusCode === 304 || response.statusCode >= 400) {
        // Drain, or the connection is held open until the pool times it out.
        await drainBody(response.body);
        return base;
      }

      const buffer = await readCapped(response.body, request.url);

      // The URL's extension decides when the server declares no Content-Type at all — a PDF
      // served as a bare download would otherwise be classified as a PDF by the processor
      // (which applies the same rule) while arriving here as mis-decoded text, and the
      // extractor would be handed zero bytes.
      const isPdf = contentKindOf(base.url, contentType) === 'pdf';
      return isPdf
        ? { ...base, bytes: new Uint8Array(buffer) }
        : { ...base, body: buffer.toString('utf8') };
    });
  }

  async close(): Promise<void> {
    await this.dispatcher?.close();
    this.dispatcher = undefined;
  }
}

/**
 * The fallback transport for JavaScript-rendered pages (acceptance I2).
 *
 * Images, fonts and media are aborted at the routing layer rather than merely left
 * un-rendered: on an image-heavy page they are most of the bytes and most of the wall clock,
 * and none of them can contribute a character of text to a document.
 *
 * `playwright` is imported dynamically so a worker process that only ever crawls static
 * sites never loads it, and so unit tests never need a browser binary present.
 */
export class PlaywrightFetcher implements Fetcher {
  readonly name = 'playwright';
  private browser: Browser | undefined;

  constructor(private readonly limiter: DomainLimiter = new DomainLimiter()) {}

  private async launch(): Promise<Browser> {
    if (this.browser) return this.browser;
    const { chromium } = await import('playwright');
    this.browser = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
    return this.browser;
  }

  async fetch(request: FetchRequest): Promise<FetchResponse> {
    const timeout = request.timeoutMs ?? FETCH_TIMEOUT_MS;
    const browser = await this.launch();

    return this.limiter.run(domainKey(request.url), async () => {
      const context = await browser.newContext({
        userAgent: USER_AGENT,
        javaScriptEnabled: true,
        bypassCSP: true,
      });

      try {
        await context.route('**/*', async (route) => {
          const type = route.request().resourceType();
          if (type === 'image' || type === 'font' || type === 'media') return route.abort();
          // Every sub-request and redirect target is checked, not just the first URL.
          try {
            await assertPublicUrl(route.request().url());
          } catch {
            return route.abort('blockedbyclient');
          }
          return route.continue();
        });

        await assertPublicUrl(request.url);
        const page = await context.newPage();
        const response = await page.goto(request.url, { waitUntil: 'networkidle', timeout });
        const html = await page.content();
        const headers = response ? await response.allHeaders() : {};

        return {
          url: page.url(),
          status: response?.status() ?? 0,
          notModified: false,
          body: html,
          via: this.name,
          ...(headers['content-type'] === undefined
            ? {}
            : { contentType: headers['content-type'] }),
          ...(headers['etag'] === undefined ? {} : { etag: headers['etag'] }),
          ...(headers['last-modified'] === undefined
            ? {}
            : { lastModified: headers['last-modified'] }),
        };
      } finally {
        await context.close();
      }
    });
  }

  async close(): Promise<void> {
    await this.browser?.close();
    this.browser = undefined;
  }
}

/**
 * The pair a crawl runs with: a cheap default and a renderer to fall back to.
 *
 * A BYO adapter replaces `renderer` (docs/05 § BYO crawler) — Firecrawl and Apify both
 * execute JavaScript server-side, so they substitute for Playwright, not for undici.
 */
export interface FetcherPair {
  plain: Fetcher;
  renderer: Fetcher;
}

/** One limiter shared by both transports, so the politeness budget is per domain, not per adapter. */
export function createFetchers(limiter: DomainLimiter = new DomainLimiter()): FetcherPair {
  return { plain: new UndiciFetcher(limiter), renderer: new PlaywrightFetcher(limiter) };
}

interface DrainableBody extends AsyncIterable<Buffer | Uint8Array | string> {
  dump?: () => Promise<void>;
  destroy?: () => void;
}

/** Drop a body we will not parse, so the keep-alive socket goes back to the pool. */
async function drainBody(body: DrainableBody): Promise<void> {
  if (typeof body.dump === 'function') {
    await body.dump();
    return;
  }
  for await (const _chunk of body) {
    // discarded
  }
}

/**
 * Read a response up to MAX_RESPONSE_BYTES. A page past that is a denial of service on
 * ourselves, not a document we can embed, so it is refused rather than truncated — a
 * truncated HTML file would hash as a different document on every retry.
 */
async function readCapped(body: DrainableBody, url: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      if (typeof body.dump === 'function') await body.dump().catch(() => undefined);
      else body.destroy?.();
      throw new Error(`GET ${url} exceeded ${MAX_RESPONSE_BYTES} bytes`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}
