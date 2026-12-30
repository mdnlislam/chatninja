# 04 — Data Model (MongoDB, Qdrant, Redis)

All documents: `_id: ObjectId`, `accountId: ObjectId` (except `users`, `workspaces`), `createdAt`, `updatedAt`. Mongoose models in `packages/db/models`. Indexes created in migrations. Soft delete via `deletedAt` where noted.

## accounts
`name`, `slug` (unique), `ownerUserId`, `workspaceId?` (v1.3), `tier` (`starter|pro|agency|none`), `features` (object), `limits` (`{bots, charsPerBot, pagesPerBot, concurrentVisitors}`), `trial` (`{messagesUsed, messagesCap}`), `retentionDays?`, `branding` (v1.3), `supportTier`, `identitySecret` (encrypted,
`select: false`), `identitySetAt?`, `onboarding`, `deletedAt?`.
Indexes: `slug` unique.

> **Added by E5.** `identitySecret` is the HMAC key docs/08 § Identity requires. It lives on
> the account rather than on a bot: docs/09 puts the screen at account level, and a customer
> signs one address for every bot they run. It is returned exactly once, in the response to
> the rotate call, and cannot be read back afterwards — which is what makes rotation
> meaningful.

## users
`email` (unique, lowercase), `passwordHash?`, `name`, `avatarUrl?`, `mfaEnabled`, `lastLoginAt`, `notificationPrefs` (v1.1: `{assignedOnly, sound, email, push, dnd}`), `presence` (v1.1 mirror of Redis: `online|away|dnd|offline`).

## memberships
`userId`, `accountId`, `role` (`owner|admin|agent|client_viewer`), `clientAccountId?` (v1.3). Unique `(userId, accountId)`.

## licenses
`accountId`, `tier`, `stripeCheckoutSessionId`, `stripePaymentIntentId`, `amountCents`, `currency`, `purchasedAt`, `refundedAt?`, `features` (snapshot).
Index `(accountId)`, `stripeCheckoutSessionId` unique.

## providerKeys
`accountId`, `clientAccountId?`, `provider` (`openai|anthropic|gemini|openai_compatible|firecrawl|apify`), `kind` (`chat|embedding|crawler`), `label`, `baseUrl?`, `encryptedSecret` (`{iv, ct, tag, dekId}`), `last4`, `lastVerifiedAt`, `status` (`ok|invalid|rate_limited`).
Index `(accountId, kind)`.

## bots
> **E1 status:** shipped as a frozen six-field stub — `accountId`, `name`, `slug`, `status`,
> `createdAt`, `updatedAt` — with both indexes and full CRUD routes. It exists in E1 because
> `(accountId, slug)` is the only compound-unique-per-tenant key in the epic, and that shape
> is the classic cross-tenant leak, so the S2 gate needs it. E3 and E6 **extend** the field
> set below; they must not rename or repurpose those six. `models.meta.test.ts` asserts the
> exact path set.

`accountId`, `clientAccountId?`, `name`, `slug` (unique per account), `status` (`draft|published|archived`), `chatKeyId`, `embeddingKeyId`, `provider`, `model`, `embeddingModel`, `temperature` (default 0.3), `systemPrompt`, `template` (`support|sales|docs|ecommerce|custom`), `persona` (`{name, avatarUrl}`), `strictness` (`strict|balanced|permissive`), `fallbackText`, `guardrails` (`{blockedTopics[], noCompetitors, noLegalMedical}`), `welcome`, `suggested[]`, `language` (`auto|<iso>`), `badgeVisible`, `aiEnabled` (default false = only people answer), `handoff` (`{triggers: {onRequest, onDoubleFallback, keywords[]}, slackEnabled, emails[], contactFormEnabled, replyPromise, unanswered: {enabled, afterMinutes}}`), `slackWebhookSecret` (encrypted, `select: false`), `theme` (widget theming object), `allowedOrigins[]`, `contentVersion`, `cache` (`{enabled, ttlHours}`), `rateLimit` (`{perVisitorPer10m}`), `typingPreview` (v1.2, default false), `stats` (`{characters, pages, chunks}`).

> **Amended by E5.** docs/04 originally listed a plain `handoff.slackWebhookUrl`. A Slack
> incoming-webhook URL is a bearer credential — anyone holding it can post into the
> customer's workspace — so it is encrypted under the account DEK as the top-level
> `slackWebhookSecret` and never returned by any route. `handoff.slackEnabled` is the
> boolean the dashboard reads. The S1 meta-test polices the path by name.
Indexes `(accountId, slug)` unique, `(accountId, status)`.

## sources
`botId`, `accountId`, `type` (`website|url|file|text|qna|notion`), `config` (website: `{startUrl, includePatterns[], excludePatterns[], render: bool, respectRobots: bool, maxPages}`; file: `{fileKey, filename, mime, size}`; qna: `{question, answer}`; notion: `{pageIds[], tokenKeyId}`), `status` (`queued|crawling|parsing|embedding|ready|error|paused`), `error?`, `pages`, `characters`, `chunks`, `lastSyncedAt?`, `schedule` (`manual|weekly|daily`, v1.1), `contentHash?`.
Index `(botId, status)`.

## documents
`sourceId`, `botId`, `accountId`, `urlOrName`, `title`, `hash`, `characters`, `status`, `error?`, `fetchedAt`.
Indexes `(sourceId)`, `(botId, hash)`.

## chunks
`documentId`, `sourceId`, `botId`, `accountId`, `ord`, `content`, `tokens`, `heading?`, `authoritative` (Q&A), `qdrantId` (uuid), `embeddingModel`, `dim`, `hash`.
Indexes `(botId, documentId, ord)`, `qdrantId` unique. Text index on `content` for fallback search.

## conversations
`botId`, `accountId`, `contactId?` (v1.1), `channel` (`widget|hosted|api|whatsapp|slack|...`), `visitorSid`, `identified?` (`{externalId, email, verified}`), `state` (v1.0: `open|handoff|closed`; v1.1: `ai_handling|handoff_requested|assigned|human_handling|snoozed|resolved|reopened`), `assigneeId?`, `tags[]`, `seqCounter` (int), `lastMessageAt`, `lastText`, `firstResponseAt?`, `resolvedAt?`, `snoozeUntil?`, `handoffAt?`, `identifiers[]`, `pageUrl`, `locale`, `country?`, `unreadForAgents` (int), `pendingAlertSeq?` (the visitor message an unanswered-email job is queued for), `rating?` (`{score, comment}`).
Indexes `(accountId, state, lastMessageAt)`, `(accountId, assigneeId, state)`, `(botId, lastMessageAt)`, `identifiers`, text `(lastText)`.

> **Amended by E5.** `aiSuppressed` is not implemented. `state === 'handoff'` already is
> the single source of truth every read path consults, and two flags that must always agree
> is a bug waiting to happen.

## conversation_events (v1.1)
`conversationId`, `accountId`, `seq`, `type` (`message|state|assign|note|typing|read`), `payload`, `actor` (`{type, id}`), `at`.
Index `(conversationId, seq)` unique. Change stream source.

## messages
`conversationId`, `botId`, `accountId`, `seq`, `clientMsgId?`, `from` (`visitor|ai|agent|system`), `authorId?`, `type` (`text|file|image|card|quick_replies|form|note`), `content`, `attachments[]` (`{_id, fileKey, name, mime, size}`, copied from `attachments`; `content` may be empty when there is at least one), `citations[]` (`{chunkId, documentId, title, url, snippet, score}`), `model?`, `tokensIn?`, `tokensOut?`, `cacheHit?`, `latencyMs?`, `feedback?` (`up|down`, set by the widget's thumbs), `deliveredAt?`, `readAt?`, `createdAt`.
Indexes `(conversationId, seq)` unique, `(accountId, clientMsgId)` unique where `clientMsgId` is a string, text `(content)`.

## attachments
`accountId`, `botId`, `visitorSid?` or `uploadedBy?` (whoever uploaded it, and the only one who may send it), `messageId?`, `conversationId?`, `fileKey`, `name`, `mime`, `size`, `status` (`pending|ready|rejected|deleting`), `deleteAfter?` (set until the file is sent, and when its bot is deleted; the worker removes the file and the row after it).
Indexes `(accountId, createdAt)`, `(botId, visitorSid, createdAt)`, `deleteAfter`.

## leads
`botId`, `accountId`, `conversationId`, `fields` (`{name, email, phone, ...}`), `source` (`form|handoff|identify`), `syncedAt?`.
Index `(botId, createdAt)`, `(accountId, "fields.email")`.

## notes (v1.1)
`conversationId`, `accountId`, `authorId`, `body`, `mentions[]`, `pinned`, `kind` (`note|ai_summary`).

## contacts (v1.1)
`accountId`, `emails[]`, `phones[]`, `externalId?`, `name?`, `company?`, `verified`, `attributes` (object), `segments[]`, `locale?`, `geo?`, `firstSeenAt`, `lastSeenAt`, `mergedInto?`.
Indexes `(accountId, emails)`, `(accountId, externalId)` unique sparse.

## macros (v1.1)
`accountId`, `shortcut`, `title`, `body`, `variables[]`. Unique `(accountId, shortcut)`.

## tools (v1.2)
`botId`, `accountId`, `name`, `description`, `parametersSchema`, `endpoint`, `method`, `auth` (`{type, encryptedValue}`), `confirmRequired`, `allowedDomains[]`, `timeoutMs`, `enabled`.

## channels (v1.2)
`botId`, `accountId`, `type` (`whatsapp|slack|wordpress`), `config` (encrypted where needed), `status`, `lastEventAt`.

## usageEvents
`botId`, `accountId`, `conversationId?`, `kind` (`chat|embed|crawl|tool`), `provider`, `model`, `tokensIn`, `tokensOut`, `estCostCents`, `cacheHit`, `at`.
Index `(botId, at)`, `(accountId, at)`. TTL 400 days.

## notifications (v1.1)
`accountId`, `recipientId`, `type`, `conversationId?`, `channel` (`push|email|slack`), `state` (`queued|sent|failed|acked`), `attempts`, `payload`.

## importBatches (v1.1)
`accountId`, `botId`, `source` (`chatbase|generic`), `status`, `report`, `fileKeys[]`.

## dataKeys (added by E1)
`accountId`, `dekId`, `wrapped` (`{iv, ct, tag}`, `select: false`), `masterKeyId`
(`sha256(masterKey).slice(0,16)`), `status` (`active|retired`), `retiredAt?`.
Indexes: `(accountId, dekId)` unique; **partial unique on `(accountId)` where
`status: 'active'`** — the database, not application code, guarantees exactly one active DEK
per account, so two concurrent first-encrypt calls cannot split an account's ciphertext
across two keys; `(masterKeyId)` drives the re-wrap scan; `(accountId)`.

The per-account DEK `docs/07-llm-gateway.md` § Key vault mandates. It has its own collection
rather than living on `accounts` because rotation needs several generations per account, and
because key material should stay out of the document read on every request. Rotating
`MASTER_KEY` re-wraps these rows and touches no field ciphertext at all — that is the point
of the envelope.

## sessions (added by E1)
`userId`, `activeAccountId`, `tokenHash` (sha256 of the raw cookie token), `csrfSecret`
(`select: false`), `userAgent?`, `ipHash?`, `lastSeenAt`, `expiresAt`, `absoluteExpiresAt`,
`revokedAt?`, `mfaSatisfied`.
Indexes: `tokenHash` unique; `userId`; TTL on `expiresAt`.

Server-side rather than a stateless token, because the session must support revocation,
immediate role-change propagation and account switching. Tenancy-exempt: resolving it is what
establishes the scope. Cookie name `_cn_sess`, deliberately distinct from the visitor
widget's `_cn_sid` (`docs/02` § Identity).

## loginTokens (added by E1)
`email`, `userId?`, `tokenHash`, `purpose` (`login|invite|verify_email`), `accountId?`,
`role?`, `expiresAt`, `consumedAt?`, `ipHash?`.
Indexes: `tokenHash` unique; `(email, purpose)`; TTL on `expiresAt`.

Single-use magic-link, invite and verification tokens. Only the hash is stored, and
consumption is one atomic `findOneAndUpdate`, so two clicks of the same link cannot both
succeed. Tenancy-exempt: looked up before a session exists.

## auditLog
`accountId`, `actor` (`{type: user|system|api|mcp, id}`), `entity`, `entityId`, `action`, `before`, `after`, `at`. Index `(accountId, at)`. TTL 2 years.

## Qdrant
- Collections `chunks_1536`, `chunks_768`, `chunks_3072` (by dimension) with named vectors `dense` (cosine) and `sparse` (BM25).
- Point id = `chunk.qdrantId`. Payload: `{accountId, botId, sourceId, documentId, chunkId, authoritative}`. Payload indexes on `botId`, `sourceId`.
- Delete by filter `{sourceId}` on source removal; `{botId}` on bot deletion.
- Nightly reconciliation job: for each bot, compare Mongo chunk ids vs Qdrant scroll; repair by re-upsert or delete.

## Redis keys
- `cache:{botId}:{hash}` → answer JSON, TTL per bot.
- `rl:visitor:{botId}:{sid}` sliding window; `rl:tenant:{accountId}:hour`.
- `presence:{userId}` TTL 45 s; `viewing:{convId}` set TTL 6 s; `typing:{convId}:{actor}` TTL 6 s.
- `trial:{accountId}` counter.
- BullMQ queues: `crawl`, `parse`, `embed`, `notify`, `purge`, `reconcile`, `export`, `import`, `webhook`.
  Job names: `source.ingest`, `crawl.page` (crawl) · `parse.source` (parse) ·
  `embed.document` (embed) · `notify.handoff`, `notify.unanswered` (notify) · `purge.source` (purge) ·
  `dek.rewrap` (reconcile).

## Invariants
1. `chunks` ↔ Qdrant points are 1:1 by `qdrantId`; reconciliation enforces.
2. `messages.seq` is strictly increasing per conversation; assigned by `$inc` on `conversations.seqCounter` inside the write.
3. A conversation has at most one `assigneeId`; assignment history lives in `conversation_events`.
4. Trial messages never exceed `trial.messagesCap`; enforced in the gateway before the provider call.
5. Every provider call logs a `usageEvents` row, even on failure (`tokensOut = 0`, `error`).
