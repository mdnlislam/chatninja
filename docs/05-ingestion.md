# 05 — Ingestion (v1.0; Notion + scheduling v1.1)

## Pipeline
`source.created` → `crawl` (website/url) or `parse` (file/text/qna) → `documents` → `chunk` → `embed` (customer key) → Qdrant upsert → `source.status = ready`. Each stage is a BullMQ job with retries (3, exponential) and per-account concurrency 2.

## Website crawler (`apps/worker/crawl`)
- Inputs: `startUrl`, `includePatterns[]`, `excludePatterns[]` (glob), `render` (Playwright), `respectRobots`, `maxPages` (tier cap).
- Discovery: fetch `robots.txt` (obey unless override + verified domain); fetch `sitemap.xml` and nested sitemaps; BFS links within the same registrable domain; canonical URL normalization (strip fragments, sort query, lowercase host); skip binary/non-HTML except PDFs (parsed).
- Fetch: plain `undici` first; if `render` or the page has < 200 chars of text, retry with Playwright (networkidle, 15 s timeout, block images/fonts). Concurrency 4 per domain, 1 req/s politeness, UA `ChatNinjaBot/1.0 (+https://chatninja.ai/bot)`.
- Extraction: Readability-style main content (`@mozilla/readability` on a JSDOM) → markdown via `turndown`; keep headings; strip nav/footer/cookie banners; capture `title`, `description`, `lang`.
- Dedupe: `hash = sha256(normalizedText)`; skip if a document with the same hash exists in the bot.
- Change detection (re-crawl): store `etag`/`last-modified`; on re-crawl, skip unchanged; delete documents that 404 twice.
- BYO crawler: if account has a Firecrawl or Apify key, use their scrape API instead of Playwright (adapter interface `Fetcher`).
- Per-page status persisted; source progress streamed to the UI (SSE endpoint `/api/v1/sources/:id/progress`).

## File parsing
- pdf: `pdf-parse` with page markers; scanned PDFs → skip with error "no text layer" (OCR is v2).
- docx: `mammoth` → markdown. txt/md: as-is. csv: rows → "col: value" lines grouped per row, max 5,000 rows.
- Size 20 MB; ClamAV scan before parse; stored through the `FileStore` adapter (`STORAGE_PROVIDER`: cloudinary | r2 | s3) under the key `{accountId}/{sourceId}/{filename}`; the key is identical on every backend.

## Text and Q&A
- Text: single document. Q&A: one document per pair, one chunk, `authoritative: true`.

## Notion (v1.1)
OAuth integration; user picks pages; fetch blocks recursively; markdown; re-sync on schedule.

## Chunking (`packages/core/chunk.ts`)
Heading-aware recursive split: split on H1/H2/H3, then paragraphs, then sentences; target 700 tokens (tiktoken `cl100k_base`), overlap 12%; prepend heading path to each chunk (`"Pricing > Refunds\n..."`); never split tables mid-row; chunk `ord` sequential.

## Embedding
- Adapter: `packages/llm/embeddings.ts` — OpenAI `/v1/embeddings` (batch 100) or OpenAI-compatible base URL. Dimension detected from first response and stored on source.
- Sparse vectors: `fastembed` `Qdrant/bm25` computed in worker (no customer cost).
- Upsert to Qdrant in batches of 100 with payload; retry on 5xx; on failure mark source `error` with the provider message.
- Re-embed job when bot embedding model changes: iterate chunks, recompute, replace points; old points deleted after success.

## Fair use
Pages per bot per tier; characters per bot per tier. At 80%: banner. At 100%: crawl stops with a clear message and an upgrade CTA; existing content stays live.

## Scheduling (v1.1)
`schedule: weekly|daily` → repeatable BullMQ job per source; change detection keeps cost low.

## Acceptance tests
- I1: 1,000-page sitemap site → `ready`, per-page statuses, ≥ 95% pages parsed, no duplicates by hash.
- I2: JS-rendered site with `render=true` → text extracted; with `render=false` → auto-fallback to Playwright when text < 200 chars.
- I3: PDF with text → chunks with page markers; scanned PDF → error "no text layer".
- I4: Q&A pair → single authoritative chunk, boosted in retrieval.
- I5: Re-crawl with 3 changed pages → exactly 3 documents re-embedded (embedding call count asserted).
- I6: Delete source → Mongo docs/chunks removed and Qdrant delete-by-filter executed; retrieval no longer returns them.
- I7: Robots disallow honored; override requires verified domain (DNS TXT or meta tag).
