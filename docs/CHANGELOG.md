# Changelog

## Unreleased

### Files and photos in chat (2026-12-30)

**Both sides can send files.** 📎, paste or a phone camera in the widget, and 📎 or paste in the
inbox. Previews, progress, Retry and remove before sending; photos shown in the thread, documents as
downloads. A message may be files only. The conversation list and the unanswered email say "Sent a
photo" or name the file.

**Storage.** Cloudinary, private assets only, uploaded straight from the browser. New variables:
`STORAGE_PROVIDER`, `CLOUDINARY_*`, `CLAMAV_HOST`, `CLAMAV_PORT`. With none set the button is hidden
and nothing else changes. Production takes images only until `CLAMAV_HOST` is set.

**Routes.** `POST /api/v1/chat/uploads`, `POST /api/v1/chat/uploads/complete`,
`POST /api/v1/bots/:id/conversations/:conversationId/uploads`, and `GET` · `POST` on
`…/uploads/:attachmentId`. `/api/v1/chat/files` exists for `STORAGE_PROVIDER=local` only.
**Migration.** `20261230090000-attachments-collection`.

**Fixed.** The built worker (`node dist/index.js`) can load bundled CommonJS packages. The security
suite starts its server on Windows.

### AI removed; messaging only (2026-12-23)

**Removed.** AI answering and everything behind it: sources, crawling, file parsing, embeddings, Qdrant,
file storage, provider keys, trial key, Behavior/Playground/Sources/Keys screens, answer feedback,
`packages/llm`, `apps/realtime` (an empty placeholder), and the `aiEnabled` switch.

**Changed.** `POST /api/v1/chat` answers with JSON `{ messageId, seq }` instead of an event stream.
The environment needs about 35 fewer variables; `SENTRY_DSN` and `CLAMAV_HOST` are no longer required in
production. Existing database collections and migrations are left as they are.

### Live chat: visitor ↔ team (2026-12-22)

**Answering visitors.** Conversations is now an inbox: a live list with unread counts next to the
open thread, a reply box (Enter sends, Shift+Enter is a newline, a failed send offers Retry), and
Close / Reopen. Replying takes the conversation over from the AI, and an AI answer in progress is
discarded. Writing to a closed conversation reopens it.

**People answer, not the AI.** `bot.aiEnabled` is off by default, including on existing bots: no
AI key, no provider call. New bots start published with only a name to fill in, and the AI screens
(Sources, Behavior, Playground, model and keys) are hidden. Handoff is called Replies. The AI code
stays; `PATCH /api/v1/bots/:id {"aiEnabled": true}` brings it and its screens back.

**Unanswered email.** If nobody replies within `handoff.unanswered.afterMinutes` (default 5), the
handoff addresses, or the account owner when there are none, get the waiting messages and a link.
One email per wait; replying or closing cancels it. Slack gets it too when configured.

**Widget.** Restores its history on reload, shows replies from the team, badges the launcher when
one arrives, keeps the draft while a turn is running, and retries a failed send with the same
`clientMsgId`.

**Sign-up page.** `/signup`, linked from the sign-in page. It also creates the first bot and opens
its inbox. `/chat` is a short address for that inbox, and `/` leads to sign-in or, when signed in,
to the inbox.

**Fixed.** Dashboard and hosted pages connect to MongoDB themselves. On a fresh server the first page
load used to fail with "buffering timed out" unless an API call had connected first.

**Runs without Redis.** With `REDIS_URL` empty, rate limits are kept in memory and the worker finds
unanswered conversations in MongoDB every 15 seconds. The AI pipeline still needs Redis.

**Routes.** `POST /api/v1/chat/events`,
`POST /api/v1/bots/:id/conversations/:conversationId/messages`,
`PATCH /api/v1/bots/:id/conversations/:conversationId`, and `?since=` on its `GET`.

**Tests.** The integration, security and e2e harnesses start pnpm correctly on Windows.

### Platform upgrade (2026-11-20)

Next.js 15 → 16.4.6, React 19.3.1, Node 20 → 24.14.0. `middleware.ts` → `proxy.ts`; removed the
`eslint` and webpack settings from `next.config.ts`; Turbopack is now used for `next build`.
See docs/DECISIONS-LOG.md.

### Storage adapter (2026-11-14)

**Files.** `createFileStore()` picks the backend from `STORAGE_PROVIDER`: `cloudinary` (default,
private raw assets, signed downloads), `r2` (Cloudflare R2) or `s3` (AWS S3 / MinIO). Upload
route, parse worker and purge all go through it. See docs/DECISIONS-LOG.md.

### E6 — Dashboard (2026-09-16)

**Bot workspace.** Eight tabs per docs/09: Sources (add website/URL/file/text/Q&A, live
progress polling, re-sync, delete, fair-use meter), Behavior (template, prompt, persona,
strictness as three explained cards, fallback, guardrails, welcome, suggested questions,
language), Playground (the real chat pipeline with a per-request strictness override and a
"why this answer" panel showing every retrieved chunk and its score), Embed (snippet, theme
editor, origin allow-list, live preview of the real widget), Conversations (table, transcript
drawer with citations, "add as Q&A", CSV), Leads (table, CSV), Handoff (triggers, Slack,
emails, contact form), Settings (model and keys, cache, rate limit, publish, delete).

**Account settings.** Account (name, retention, plan and limits), Team (invite, roles,
remove — no seat counter anywhere), Keys (guided per provider, verify, delete), Identity
(HMAC secret, rotate, shown once).

**Routes.** `GET /api/v1/accounts`, `PATCH /api/v1/accounts`,
`POST /api/v1/accounts/identity`, `PATCH`/`DELETE /api/v1/members/:memberId`,
`GET /api/v1/bots/:id/conversations` (+`:conversationId`, +CSV), `GET /api/v1/bots/:id/leads`
(+CSV). Chat gained `debug` for the playground's retrieval trace, gated on a session.

**Design tokens.** `--cn-success-text`, `--cn-warning-text` and `--cn-danger-text`, tuned to
clear 4.5:1 in both themes. The originals were fills and failed as text at 2.53:1.

**Acceptance.** D1–D3 and axe AA across all twelve screens in `tests/e2e/dashboard.spec.ts`.

### E5 — Widget and `$cn` SDK (2026-09-16)

**Bundles.** `cn.js` 8118 bytes (budget 8192) installs `$cn`, paints the launcher, fetches
the bot's public config and lazy-loads the panel on first open or a 5 s idle prefetch.
`chat.js` 13.1 KB gzipped (budget 80 KB) is a Preact panel in a shadow root: streaming text
with markdown, collapsible citations, thumbs feedback, suggested chips, lead form, handoff
card, Turnstile state, session persistence, unread badge, RTL, reduced motion.

**Safety.** Markdown renders to Preact vnodes; no path from model output to parsed HTML, and
link hrefs are whitelisted to http/https/mailto. The origin allow-list supports wildcards
and answers 403 with no detail (W5).

**Hosted page.** `/b/<account>/<bot>` loads the same `cn.js` rather than reimplementing the
chat. `/widget/v1/:file` serves the bundles until E8 brings up the CDN.

**Handoff (docs/10).** Request phrases, customer keywords and two consecutive fallbacks move
a conversation to `handoff`, suppress the AI and enqueue `notify.handoff`, which delivers to
Slack and email independently.

**API.** Full bot configuration on `POST`/`PATCH /api/v1/bots`, the `leads` collection,
`messages.feedback`, public `/api/v1/chat/config|feedback|lead`, CORS on the widget routes,
and the 15 s SSE heartbeat docs/06 specifies.

**Acceptance.** W1, W3 and W5 in `tests/e2e/widget.spec.ts`, against the real bundle on a
fixture page.

**Fixes found while building.**

- The S2 cross-tenant fuzz sent one generic body to every route, so any route with a
  stricter schema answered 400 before the handler ran — its cross-tenant path was never
  exercised. Routes now get a schema-valid probe body and a `validation_failed` response is
  itself a failure.
- `pnpm test:e2e` never set `APP_ENV`, so `next start` ran as production and the env schema
  rejected the dev `.env`. Every test touching `env()` returned 500.
- `pnpm dev` started the worker without the root `.env`; it died on its first `env()` call,
  leaving the web app up and every crawl, parse and embed job queued forever.
- A bot with no chat key threw from inside the SSE stream's `pull`, after the headers were
  sent — the visitor's connection died with no `error` frame and the widget waited forever.

### E4 — Retrieval + chat (2026-09-16)

`POST /api/v1/chat` streams SSE (`token`, `citations`, `done`, `error`, `handoff`). Hybrid
retrieval (dense + BM25, RRF, ×1.5 authoritative boost, strictness cut), prompt assembly
with `<<untrusted source data>>`, citation parse, answer cache keyed on
`normalize(message)+contentVersion`, visitor rate limit then Turnstile (S4). R1–R6 live in
`tests/integration/chat/r1-r6.int.test.ts`.

### E3 — Ingestion (2026-09-16)

**Pipeline.** `source.created` forks to `source.ingest` (website/url) or `parse.source`
(file/text/qna), then `embed.document` on the customer's embedding key. Sparse BM25 is
computed in-process. Qdrant upserts are content-addressed so a retry overwrites its own
points. `purge.source` deletes Mongo documents/chunks, Qdrant points by `sourceId`, and the
MinIO prefix.

**Crawler.** undici first, Playwright when `render` is set or the page has fewer than 200
characters of text. Sitemap indexes, robots.txt (override requires a verified domain),
etag/last-modified change detection, hash dedupe, fair-use page budget.

**Files.** MinIO store, ClamAV INSTREAM (allow-all in local dev), pdf/docx/csv/txt/md
parsers. A scanned PDF fails with exactly `no text layer`. Upload route:
`POST /api/v1/bots/:id/sources/upload`.

**Acceptance.** I1–I7 live in `tests/integration/ingestion/i1-i7.int.test.ts` against a
fixture HTTP site.

### E2 — LLM gateway (2026-09-16)

BYOK adapters for OpenAI-compatible, Anthropic and Gemini; trial cap; usageEvents.

### E1 — Foundation (2026-09-15)

**Tenant isolation (S2).** AsyncLocalStorage carries the request or job's tenant context,
and a global Mongoose plugin injects the `accountId` filter into every query. The plugin is
fail-closed: a query on a tenant-scoped model with no context throws rather than running
unfiltered. Covers 14 query operations, aggregation (prepending `$match`, forbidding the
stages that escape it), document validation and save, `insertMany`, and `bulkWrite`.
`estimatedDocumentCount` and `watch` throw. Exemption is declared per-schema and diffed
against a reviewed allow-list by test.

**Key vault (S1).** `MASTER_KEY` wraps a per-account DEK; the DEK encrypts field ciphertext,
bound to `accountId|collection|field` by its AAD. Decryption returns a `Secret` whose every
serialization route yields `[redacted]`. Rotation accepts two master keys at once, and the
`dek.rewrap` job moves keys — never data — with a compare-and-set.

**Auth.** Hand-rolled, server-side sessions. Magic link and argon2id password, session-bound
double-submit CSRF plus an Origin check, and roles resolved from an exhaustive permission
matrix. Signup writes user, account, owner membership and the first DEK in one transaction.

**Data.** Nine collections, nine reversible migrations, an idempotent seed, and an index
drift gate that asserts the schema declarations and the migration set agree.

**Worker.** Nine BullMQ queues from `docs/04`, a registry that cannot drift from that list,
tenant context re-entry on the consume side, graceful drain, and health/readiness/metrics.

**Tooling.** pnpm workspaces, strict TypeScript, ESLint 9 (with four rules that are part of
the security design), Prettier, lefthook, Vitest unit/integration/security projects,
Playwright, Docker Compose for dev and CI, and a GitHub Actions pipeline gated on `ci-ok`.

### Documentation changed by E1

- `docs/04-data-model.md` gains `dataKeys`, `sessions` and `loginTokens`, and records the
  frozen `bots` stub.
- `docs/DECISIONS-LOG.md` records 22 decisions.
