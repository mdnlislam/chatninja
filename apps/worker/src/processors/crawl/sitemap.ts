/**
 * Sitemap discovery, including nested sitemap indexes.
 *
 * docs/05-ingestion.md § Website crawler: "fetch `sitemap.xml` and nested sitemaps".
 * Acceptance I1 is a 1,000-page sitemap site, so this is the primary discovery path — BFS
 * over links is the fallback for sites that publish no sitemap, not the other way round.
 *
 * The XML is read with a regex over `<loc>` rather than a DOM parse. A sitemap index can
 * point at tens of megabytes of XML across dozens of files, and the only fields we use are
 * `loc` and `lastmod`; building a document tree for each one costs memory the worker does
 * not need to spend. It also means no XML parser sees hostile input, so XXE and billion-laughs
 * are not attack surface here at all.
 */
import { decodeHtmlEntities, normalizeUrl } from './urls';

export interface SitemapEntry {
  url: string;
  lastModified?: string;
}

export interface ParsedSitemap {
  /** Page URLs from a `<urlset>`. */
  entries: SitemapEntry[];
  /** Child sitemap URLs from a `<sitemapindex>`. */
  children: string[];
}

/** A hard ceiling on index recursion, so a sitemap that points at itself cannot loop. */
export const MAX_SITEMAP_DEPTH = 5;

const BLOCK_PATTERN = /<(url|sitemap)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
const LOC_PATTERN = /<loc\b[^>]*>([\s\S]*?)<\/loc\s*>/i;
const LASTMOD_PATTERN = /<lastmod\b[^>]*>([\s\S]*?)<\/lastmod\s*>/i;

function textOf(block: string, pattern: RegExp): string | undefined {
  const value = pattern.exec(block)?.[1];
  if (value === undefined) return undefined;
  // CDATA is legal around a <loc> and common in generated sitemaps.
  const unwrapped = value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
  return unwrapped === '' ? undefined : decodeHtmlEntities(unwrapped);
}

/**
 * Splits a sitemap into page entries and child sitemaps.
 *
 * The element name inside each block decides which list it lands in, so a malformed file
 * that mixes `<url>` and `<sitemap>` still yields something usable rather than nothing.
 */
export function parseSitemap(xml: string, baseUrl?: string): ParsedSitemap {
  const entries: SitemapEntry[] = [];
  const children: string[] = [];

  for (const match of xml.matchAll(BLOCK_PATTERN)) {
    const kind = match[1]?.toLowerCase();
    const block = match[2] ?? '';
    const loc = textOf(block, LOC_PATTERN);
    if (loc === undefined) continue;

    const url = normalizeUrl(loc, baseUrl);
    if (url === undefined) continue;

    if (kind === 'sitemap') {
      children.push(url);
      continue;
    }
    const lastModified = textOf(block, LASTMOD_PATTERN);
    entries.push({ url, ...(lastModified === undefined ? {} : { lastModified }) });
  }

  return { entries, children };
}

/** Fetches one sitemap's body, or undefined when it is missing or not XML. */
export type SitemapLoader = (url: string) => Promise<string | undefined>;

export interface DiscoverSitemapOptions {
  /** Stop once this many entries have been collected; I1's budget is the tier's maxPages. */
  maxEntries: number;
  maxDepth?: number;
}

/**
 * Walks sitemaps breadth-first from `roots`, following `<sitemapindex>` children.
 *
 * Breadth-first rather than depth-first so a site whose first child sitemap is enormous does
 * not consume the whole entry budget before the others are seen — a customer whose
 * `/blog-sitemap.xml` is 50k URLs would otherwise never get their `/docs` pages crawled.
 */
export async function discoverSitemapEntries(
  roots: readonly string[],
  load: SitemapLoader,
  options: DiscoverSitemapOptions,
): Promise<SitemapEntry[]> {
  const maxDepth = options.maxDepth ?? MAX_SITEMAP_DEPTH;
  const visited = new Set<string>();
  const found = new Map<string, SitemapEntry>();

  let frontier = [...new Set(roots)];
  for (let depth = 0; depth <= maxDepth && frontier.length > 0; depth += 1) {
    const next: string[] = [];

    for (const url of frontier) {
      if (found.size >= options.maxEntries) break;
      if (visited.has(url)) continue;
      visited.add(url);

      const body = await load(url);
      if (body === undefined) continue;

      const parsed = parseSitemap(body, url);
      for (const entry of parsed.entries) {
        if (found.size >= options.maxEntries) break;
        // First sighting wins, so an entry's lastmod comes from the sitemap that owns it.
        if (!found.has(entry.url)) found.set(entry.url, entry);
      }
      for (const child of parsed.children) {
        if (!visited.has(child)) next.push(child);
      }
    }
    frontier = next;
  }

  return [...found.values()];
}

/**
 * Where to start looking: whatever robots.txt advertised, plus the conventional location.
 * robots-advertised sitemaps come first because a site that bothers to declare one is
 * declaring the authoritative list.
 */
export function sitemapRoots(startUrl: string, fromRobots: readonly string[]): string[] {
  const roots = new Set<string>();
  for (const declared of fromRobots) {
    const normalized = normalizeUrl(declared, startUrl);
    if (normalized !== undefined) roots.add(normalized);
  }
  const conventional = normalizeUrl('/sitemap.xml', startUrl);
  if (conventional !== undefined) roots.add(conventional);
  return [...roots];
}
