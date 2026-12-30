# 02 — Decisions (tie-breaker for everything)

When a doc is ambiguous, this file wins. When this file is silent, pick the simplest option, log it in `DECISIONS-LOG.md`, continue.

## Identity
- Name Chat Ninja; domain chatninja.ai; app `app.chatninja.ai`; API `api.chatninja.ai`; CDN `cdn.chatninja.ai`; hosted bots `bots.chatninja.ai/<slug>`; MCP `mcp.chatninja.ai` (v1.2).
- SDK global `$cn`; cookies `_cn_sid` (visitor session), `_cn_uid` (identified user); localStorage mirror `cn:*`.
- Badge text "Powered by Chat Ninja" linking to chatninja.ai with `?ref=badge`.

## Commercial
- Tiers $59/$129/$249 one-time. No SLA rail. No subscriptions in v1.x. Managed credits add-on is v2 at the earliest.
- Seats unlimited per account. Client sub-accounts need Agency.
- Trial: shared trial key (`TRIAL_OPENAI_KEY`), 50 messages per account, GPT-4o-mini only, watermark "trial" in playground; no trial on embedded widget (must connect a key to publish).
- Fair use enforced softly: warning banner at 80%, slower crawl queue at 100%, never a disabled bot. Concurrent visitors above cap: widget switches to long-polling.
- Refund 30 days via Stripe; account retained 30 days after refund then purged.

## Scope by version (see 19-build-plan.md)
- v1.0 handoff = notify-and-route only. Live inbox = v1.1. Email channel = v2.
- v1.0 providers: OpenAI, Anthropic, Gemini, OpenAI-compatible (base URL + key). Embeddings: OpenAI `text-embedding-3-small` or OpenAI-compatible `/embeddings`.
- v1.0 sources: website crawl, URLs, files, text, Q&A. Notion v1.1.

## Attribution of answers
- Strictness → retrieval score threshold on fused rank: Strict 0.62, Balanced 0.45, Permissive 0.30 (tunable constants in `packages/core/config.ts`). Below threshold: Strict → fallback; Balanced → answer with "I'm not certain" prefix and citations if any; Permissive → answer from general knowledge with a note.
- Every grounded answer includes ≥ 1 citation.

## Retrieval math
- Qdrant hybrid: dense (customer embedding) + sparse (BM25 via `fastembed` sparse model computed in worker) fused by Qdrant RRF; top 20 each → top 6 to the prompt; context budget = min(model window, 12k tokens) − 1.5k reserved for output.
- Chunk ~700 tokens, 12% overlap, heading-aware; Q&A pairs stored as single chunks with `authoritative: true` and boosted ×1.5 in fusion.

## Real-time (v1.1)
- Socket.IO + Redis adapter. Rooms `tenant:{accountId}`, `conv:{id}`, `agent:{userId}`, `visitor:{sid}`.
- `conversation_events` is the single ordered stream per conversation; messages carry server-assigned `seq` (atomic `$inc` on conversation). Clients dedupe by `clientMsgId`, order by `seq`, replay delta on reconnect with `lastSeq`.
- Presence in Redis with 45 s TTL, heartbeat 20 s. Typing/viewing keys TTL 6 s.
- Fallback to long-polling above concurrent fair use.

## Privacy and abuse
- Typing preview off by default, opt-in per bot, disabled when `navigator.doNotTrack === "1"`.
- Retention forever by default; setting 30/90/365 days; purge job nightly.
- Uploads: allow-list pdf/docx/txt/md/csv/png/jpg/webp, 10 MB (Cloudinary's free-plan limit), ClamAV scan, signed URLs 1 h. Without ClamAV, production accepts images only. Storage sits behind a `FileStore` adapter (Cloudinary; `local` for development).
- Rate limits: visitor 20 messages / 10 min / bot (Redis sliding window), CAPTCHA (Cloudflare Turnstile) after limit; tenant 5,000 messages / hour soft cap with alert.
- Contact merge only on verified email/phone or `externalId`; manual merge with 7-day undo.
- Search exact-match: `identifiers[]` extracted by regex `[A-Z0-9#-]{6,}` and emails, indexed; plus Mongo text index on message content.

## Hosting
- Hetzner Cloud Ashburn (`ash`). Three nodes at launch (app CPX31, worker CPX41, data CCX23). Cloudflare proxied. MinIO on data node. Backups to Hetzner Object Storage nightly, 30-day retention.
- EU residency is v2; privacy page states US hosting.

## UI
- Design skills mandatory (17-design-ui.md). Claude decides UI; founder reviews per release.

## Things we will not do in v1.x
First-click attribution of leads, campaigns, knowledge-base product, video, co-browsing, translation, native apps, self-host, per-competitor importers other than Chatbase.
