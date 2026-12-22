/**
 * URL canonicalisation and scope rules for the crawler.
 *
 * docs/05-ingestion.md § Website crawler (Discovery): "canonical URL normalization (strip
 * fragments, sort query, lowercase host); BFS links within the same registrable domain;
 * skip binary/non-HTML except PDFs".
 *
 * Normalisation is the crawler's first line of defence against I1's "no duplicates by
 * hash": `?b=2&a=1`, `?a=1&b=2` and `#section` are one page, and fetching them three times
 * would spend three of the tier's page budget on one document. The content hash in
 * extract.ts catches whatever slips through; this catches it before the request is made.
 *
 * Registrable domain rather than host, because `docs.example.com` and `www.example.com` are
 * the same site to a customer but different hosts to `URL`. Scope is deliberately NOT
 * "same host": a docs subdomain is exactly the content a support bot needs.
 */

/** Only these schemes are ever requested; `mailto:`, `tel:` and `javascript:` are links, not pages. */
const CRAWLABLE_PROTOCOLS = new Set(['http:', 'https:']);

const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443' };

/**
 * Multi-label public suffixes we care about, kept as a short list rather than a full Public
 * Suffix List dependency: the list is only consulted to decide whether two hosts belong to
 * the same customer, and being wrong costs a narrower or wider crawl, never a correctness
 * bug. Add entries here rather than taking a PSL dependency for a handful of TLDs.
 */
const MULTI_LABEL_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'me.uk',
  'net.uk',
  'sch.uk',
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'gov.au',
  'co.nz',
  'net.nz',
  'org.nz',
  'govt.nz',
  'co.za',
  'org.za',
  'co.jp',
  'ne.jp',
  'or.jp',
  'ac.jp',
  'go.jp',
  'com.br',
  'net.br',
  'org.br',
  'gov.br',
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'com.mx',
  'com.ar',
  'com.tr',
  'com.sg',
  'com.hk',
  'co.in',
  'net.in',
  'org.in',
  'co.kr',
  'or.kr',
  'com.tw',
  'co.il',
  'com.pl',
  'com.ua',
  'com.my',
  'com.ph',
  'co.th',
  'co.id',
  'github.io',
  'pages.dev',
  'vercel.app',
  'netlify.app',
]);

/**
 * File extensions that are certainly not a page. PDFs are deliberately absent: docs/05
 * crawls them and hands the bytes to the PDF text extractor.
 */
const BINARY_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'ico',
  'bmp',
  'tif',
  'tiff',
  'avif',
  'mp3',
  'mp4',
  'm4a',
  'm4v',
  'wav',
  'ogg',
  'webm',
  'avi',
  'mov',
  'mkv',
  'flac',
  'zip',
  'gz',
  'tgz',
  'bz2',
  'xz',
  'rar',
  '7z',
  'tar',
  'dmg',
  'exe',
  'msi',
  'apk',
  'deb',
  'rpm',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'odt',
  'ods',
  'odp',
  'rtf',
  'css',
  'js',
  'mjs',
  'map',
  'json',
  'xml',
  'rss',
  'atom',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'eot',
]);

export type ContentKind = 'html' | 'pdf' | 'skip';

export interface ScopeOptions {
  /** The crawl's seed; its registrable domain bounds the BFS. */
  startUrl: string;
  includePatterns?: readonly string[];
  excludePatterns?: readonly string[];
}

/**
 * Canonical form of a URL, or `undefined` when it is not something we crawl.
 *
 * `base` lets a page's relative hrefs be resolved against the page they were found on,
 * which is how the BFS turns `href="/pricing"` into a frontier entry.
 */
export function normalizeUrl(input: string, base?: string): string | undefined {
  const trimmed = input.trim();
  if (trimmed === '') return undefined;

  let url: URL;
  try {
    url = base === undefined ? new URL(trimmed) : new URL(trimmed, base);
  } catch {
    return undefined;
  }

  if (!CRAWLABLE_PROTOCOLS.has(url.protocol)) return undefined;

  // Lowercase host. `URL` already lowercases the hostname, but the port and an explicit
  // default port do survive, and `https://Example.com:443/` must equal `https://example.com/`.
  url.protocol = url.protocol.toLowerCase();
  url.hostname = url.hostname.toLowerCase();
  if (url.port !== '' && url.port === DEFAULT_PORTS[url.protocol]) url.port = '';

  // Strip the fragment: it never reaches the server, so two URLs differing only by it are
  // one request and one document.
  url.hash = '';

  // Credentials in a crawl URL are almost always a copy-paste accident and would end up in
  // a document's `urlOrName`, which the dashboard renders.
  url.username = '';
  url.password = '';

  if (url.pathname === '') url.pathname = '/';

  // Sort the query so parameter order stops being an identity. Sorted by name then value so
  // repeated names (`?tag=a&tag=b`) keep a stable, comparable order.
  const params = [...url.searchParams.entries()].sort(([aName, aValue], [bName, bValue]) =>
    aName === bName ? aValue.localeCompare(bValue) : aName.localeCompare(bName),
  );
  url.search = '';
  for (const [name, value] of params) url.searchParams.append(name, value);

  return url.toString();
}

/** The registrable domain ("example.co.uk") of a hostname, or the host itself if unknown. */
export function registrableDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  // An IP literal has no registrable domain; comparing it to itself is the right behaviour.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return host;

  const labels = host.split('.');
  if (labels.length <= 2) return host;

  const lastTwo = labels.slice(-2).join('.');
  if (MULTI_LABEL_SUFFIXES.has(lastTwo)) return labels.slice(-3).join('.');
  return lastTwo;
}

/** docs/05: the BFS stays inside the seed's registrable domain. */
export function isSameRegistrableDomain(a: string, b: string): boolean {
  try {
    return registrableDomain(new URL(a).hostname) === registrableDomain(new URL(b).hostname);
  } catch {
    return false;
  }
}

/** The per-domain politeness key: one bucket per registrable domain, not per host. */
export function domainKey(url: string): string {
  try {
    return registrableDomain(new URL(url).hostname);
  } catch {
    return url;
  }
}

function extensionOf(pathname: string): string {
  const lastSegment = pathname.slice(pathname.lastIndexOf('/') + 1);
  const dot = lastSegment.lastIndexOf('.');
  return dot === -1 ? '' : lastSegment.slice(dot + 1).toLowerCase();
}

/**
 * What a URL is, judged from its path alone — used to drop obvious binaries before spending
 * a request on them. The response's Content-Type is authoritative and re-checked in
 * `contentKindOf`; this is only the cheap pre-filter.
 */
export function contentKindOfUrl(url: string): ContentKind {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'skip';
  }
  const extension = extensionOf(parsed.pathname);
  if (extension === 'pdf') return 'pdf';
  if (BINARY_EXTENSIONS.has(extension)) return 'skip';
  return 'html';
}

/** What a fetched response is, from its Content-Type; falls back to the URL's extension. */
export function contentKindOf(url: string, contentType: string | undefined): ContentKind {
  if (contentType === undefined || contentType === '') return contentKindOfUrl(url);
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'application/pdf' || mime === 'application/x-pdf') return 'pdf';
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return 'html';
  // Sitemaps are fetched by discovery, not stored as documents; still not 'skip' here
  // because the fetcher uses this to decide whether to decode a text body.
  if (mime === 'text/xml' || mime === 'application/xml' || mime === 'application/rss+xml') {
    return 'html';
  }
  return 'skip';
}

/**
 * Glob match for `includePatterns` / `excludePatterns`.
 *
 * `*` matches any run of characters including `/`, because these patterns are written by
 * customers against URLs ("https://site.com/docs/*", "*\/blog/*") where path-segment-aware
 * globbing is a surprise, not a feature. `?` matches one character.
 */
export function matchesGlob(pattern: string, value: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const expression = escaped.replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${expression}$`, 'i').test(value);
}

/**
 * Whether a discovered URL belongs in the frontier. Exclude beats include, and an empty
 * include list means "everything on the domain" — the default for "crawl my site".
 */
export function isInScope(url: string, options: ScopeOptions): boolean {
  if (!isSameRegistrableDomain(url, options.startUrl)) return false;
  if (contentKindOfUrl(url) === 'skip') return false;

  const excludes = options.excludePatterns ?? [];
  if (excludes.some((pattern) => matchesGlob(pattern, url))) return false;

  const includes = options.includePatterns ?? [];
  if (includes.length === 0) return true;
  return includes.some((pattern) => matchesGlob(pattern, url));
}

/**
 * Every crawlable link on a page, canonicalised and de-duplicated, in document order.
 *
 * The extraction is a regex over the raw HTML rather than a second JSDOM parse: extract.ts
 * has already paid for one DOM and throws away everything outside the article, but the BFS
 * needs the nav links that Readability strips.
 */
export function extractLinks(html: string, pageUrl: string): string[] {
  const seen = new Set<string>();
  const hrefPattern = /<a\b[^>]*?\shref\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

  for (const match of html.matchAll(hrefPattern)) {
    const raw = match[2] ?? match[3] ?? match[4];
    if (raw === undefined) continue;
    const normalized = normalizeUrl(decodeHtmlEntities(raw), pageUrl);
    if (normalized !== undefined) seen.add(normalized);
  }
  return [...seen];
}

/** The five predefined XML entities plus numeric escapes — enough for href and <loc>. */
export function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, digits: string) => String.fromCodePoint(Number(digits)))
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}
