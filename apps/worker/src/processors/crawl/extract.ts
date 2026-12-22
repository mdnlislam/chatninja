/**
 * Turning a fetched page into the markdown a document stores.
 *
 * docs/05-ingestion.md § Website crawler (Extraction): "Readability-style main content
 * (`@mozilla/readability` on a JSDOM) → markdown via `turndown`; keep headings; strip
 * nav/footer/cookie banners; capture `title`, `description`, `lang`."
 *
 * Headings survive because docs/05 § Chunking splits on H1/H2/H3 and prepends the heading
 * path to every chunk ("Pricing > Refunds\n..."). Losing them here would not just lose
 * formatting, it would flatten the chunker into a paragraph splitter and cost retrieval
 * quality on every answer.
 *
 * The hash is taken over *normalised* text, not over the markdown: docs/05 § Dedupe and
 * change detection compare pages across re-crawls, and a template that re-orders its
 * whitespace or re-wraps a paragraph must not read as a changed page. I5 asserts exactly
 * this — three changed pages means three re-embeds, not a thousand.
 */
import { createHash } from 'node:crypto';

import { Readability } from '@mozilla/readability';
import { JSDOM, VirtualConsole } from 'jsdom';
import TurndownService from 'turndown';

/** docs/05 § Website crawler: under this much text, retry the page with Playwright. */
export const MIN_TEXT_CHARS = 200;

export interface ExtractedPage {
  title?: string;
  description?: string;
  lang?: string;
  /** Main content as markdown, headings preserved. */
  markdown: string;
  /** Plain text of the main content — the render decision and the hash both read this. */
  text: string;
}

/**
 * Chrome, nav and consent UI, removed before Readability runs.
 *
 * Readability drops most of this on its own, but not reliably on sites whose main content
 * is thin: a page with two paragraphs and a large cookie overlay can score the overlay as
 * the article. The consent selectors are deliberately narrow — matching bare `[class*=cookie]`
 * would gut a bakery's product page — so they name the consent libraries and the
 * banner/consent compound words rather than the word "cookie" alone.
 */
const STRIP_SELECTORS = [
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'iframe',
  'nav',
  'header',
  'footer',
  'aside',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[aria-hidden="true"]',
  '#onetrust-consent-sdk',
  '#onetrust-banner-sdk',
  '#CybotCookiebotDialog',
  '.cc-window',
  '[class*="cookie-banner" i]',
  '[class*="cookie-consent" i]',
  '[class*="cookieconsent" i]',
  '[id*="cookie-banner" i]',
  '[id*="cookie-consent" i]',
  '[class*="gdpr" i]',
  '[class*="consent-banner" i]',
].join(',');

let turndown: TurndownService | undefined;

function turndownService(): TurndownService {
  if (turndown) return turndown;
  const service = new TurndownService({
    // ATX headings (`## Pricing`) because docs/05 § Chunking splits on `#` prefixes; setext
    // underlining would make the heading path unparseable.
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    hr: '---',
  });
  // An image contributes an alt string and a URL to the embedding and nothing to the answer.
  service.remove(['script', 'style']);
  service.addRule('dropImages', { filter: 'img', replacement: () => '' });
  turndown = service;
  return service;
}

function normalizeWhitespace(value: string): string {
  // One space for every run of whitespace, so re-wrapping a paragraph or re-indenting a
  // template does not change the hash. JS `\s` already covers the non-breaking spaces and
  // zero-width joiners that CMS templates scatter through markup.
  return value.replace(/\s+/g, ' ').trim();
}

/** The text a hash and the 200-character render decision are both computed over. */
export function normalizeText(value: string): string {
  return normalizeWhitespace(value);
}

/** docs/05 § Dedupe: `hash = sha256(normalizedText)`. */
export function contentHash(text: string): string {
  return createHash('sha256').update(normalizeText(text), 'utf8').digest('hex');
}

function metaContent(document: Document, selectors: readonly string[]): string | undefined {
  for (const selector of selectors) {
    const value = document.querySelector(selector)?.getAttribute('content')?.trim();
    if (value !== undefined && value !== '') return value;
  }
  return undefined;
}

/**
 * Extracts main content from an HTML string.
 *
 * `url` matters: Readability resolves relative links against it, so a document stores
 * absolute URLs and a citation rendered in the widget points somewhere real.
 */
export function extractFromHtml(html: string, url: string): ExtractedPage {
  // jsdom logs every CSS parse error on a real-world page to the console; the crawler's
  // logs are for crawl outcomes, not for other people's stylesheets.
  const dom = new JSDOM(html, { url, virtualConsole: new VirtualConsole() });
  const { document } = dom.window;

  // Metadata first: Readability mutates the document it is given, and the <head> it reads
  // from may not survive.
  const title = document.title.trim() || metaContent(document, ['meta[property="og:title"]']);
  const description = metaContent(document, [
    'meta[name="description"]',
    'meta[property="og:description"]',
    'meta[name="twitter:description"]',
  ]);
  const lang =
    document.documentElement.getAttribute('lang')?.trim() ||
    metaContent(document, ['meta[property="og:locale"]', 'meta[http-equiv="content-language"]']);

  for (const element of document.querySelectorAll(STRIP_SELECTORS)) element.remove();

  const article = new Readability(document, { charThreshold: 100 }).parse();

  // Readability returns null on a page with no article-shaped content — a link index, a
  // pricing table, a landing page. Those are still worth ingesting, so fall back to the
  // stripped body rather than treating the page as empty and triggering a pointless render.
  const contentHtml = article?.content ?? document.body?.innerHTML ?? '';
  const textContent = article?.textContent ?? document.body?.textContent ?? '';

  const text = normalizeText(textContent);
  const resolvedTitle = (article?.title ?? title ?? '').trim();
  const resolvedLang = (article?.lang ?? lang ?? '').trim();

  // Readability removes the heading it identified as the article title, so the markdown of a
  // well-formed page starts at H2. Putting the title back as the H1 is not cosmetic: docs/05
  // § Chunking builds each chunk's heading path from the markdown, and without it every
  // chunk on the page would be labelled "How to request a refund" with no page context.
  const markdown = withTitleHeading(
    tidyMarkdown(turndownService().turndown(contentHtml)),
    resolvedTitle,
  );

  return {
    markdown,
    text,
    ...(resolvedTitle === '' ? {} : { title: resolvedTitle }),
    ...(description === undefined ? {} : { description }),
    ...(resolvedLang === '' ? {} : { lang: resolvedLang.slice(0, 12) }),
  };
}

function withTitleHeading(markdown: string, title: string): string {
  if (title === '' || /^#\s/.test(markdown)) return markdown;
  return markdown === '' ? `# ${title}` : `# ${title}\n\n${markdown}`;
}

/** Turndown leaves ragged blank runs behind once images and chrome are gone. */
function tidyMarkdown(markdown: string): string {
  return markdown
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface RenderDecision {
  render: boolean;
  reason: 'requested' | 'thin-text' | 'not-needed';
}

/**
 * docs/05 § Website crawler and acceptance I2: render when the source asks for it, and
 * *also* when a plain fetch produced under 200 characters — that signature is a client-side
 * framework serving an empty shell, and I2 asserts the fallback happens with `render=false`.
 */
export function renderDecision(text: string, renderRequested: boolean): RenderDecision {
  if (renderRequested) return { render: true, reason: 'requested' };
  if (normalizeText(text).length < MIN_TEXT_CHARS) return { render: true, reason: 'thin-text' };
  return { render: false, reason: 'not-needed' };
}

/** The exact message docs/05 I3 asserts, and the one processors/parse/pdf.ts uses. */
export const NO_TEXT_LAYER = 'no text layer';

/**
 * `[page 3]`, not `## Page 3`.
 *
 * docs/05 § Chunking splits on H1/H2/H3 and prepends the heading path to every chunk. A page
 * number is not a section: promoting it to a heading forces a chunk boundary at every page
 * break — cutting sentences that run across one — and stamps "Page 3" on every chunk in
 * place of the section it belongs to. Same convention, and the same reasoning, as
 * processors/parse/pdf.ts, so a PDF ingested as a file and the same PDF found by the crawler
 * chunk identically.
 */
export function pdfPageMarker(page: number): string {
  return `[page ${page}]`;
}

/**
 * Text of a linked PDF, with the page markers docs/05 § File parsing requires.
 *
 * docs/05 crawls PDFs rather than skipping them, so a manual or a price list linked from a
 * site is ingested with the rest of it. `pdf-parse` is imported dynamically because it pulls
 * in pdf.js, which is megabytes the crawler should not load on a site that links no PDFs
 * (and which unit tests must not need at all).
 *
 * Pages with no text are dropped *before* the empty check, which is the whole point of it: a
 * scan is a valid PDF full of images that pdf.js reads as a document of zero characters, so
 * a marker-per-page rendering of it is not empty and would sail through as a document made
 * entirely of "[page 1] [page 2]". The owner would then watch the bot answer "I don't know"
 * about a manual it reports having read.
 */
export async function extractPdf(bytes: Uint8Array, name: string): Promise<ExtractedPage> {
  const { PDFParse } = await import('pdf-parse');
  // Copied into a fresh Uint8Array: pdf.js transfers the array it is handed to its worker
  // and takes ownership of it, which would leave the caller's bytes detached.
  const parser = new PDFParse({ data: new Uint8Array(bytes) });
  try {
    const result = await parser.getText();
    const pages = result.pages.filter((page) => page.text.trim().length > 0);

    // docs/05: a scanned PDF has no text layer and OCR is v2. Failing loudly here is the
    // difference between a customer seeing "no text layer" and seeing an empty document.
    if (pages.length === 0) throw new Error(NO_TEXT_LAYER);

    const content = pages
      .map((page) => `${pdfPageMarker(page.num)}\n${page.text.trim()}`)
      .join('\n\n');

    return {
      markdown: tidyMarkdown(content),
      text: normalizeText(content),
      title: await pdfTitle(parser, name),
    };
  } finally {
    await parser.destroy();
  }
}

/**
 * The PDF's own title if it declares one, so the sources list and a citation show
 * "Support Handbook" rather than a 120-character URL.
 */
async function pdfTitle(
  parser: { getInfo: () => Promise<unknown> },
  name: string,
): Promise<string> {
  try {
    const info = (await parser.getInfo()) as { info?: unknown };
    const declared = (info.info as Record<string, unknown> | undefined)?.['Title'];
    if (typeof declared === 'string' && declared.trim() !== '') return declared.trim();
  } catch {
    // An unreadable Info dictionary is not a reason to fail a PDF whose text we already have.
  }
  return name;
}
