# Decisions log (append-only; maintained by Claude Code)

| Date | Epic | Decision | Reason |
|---|---|---|---|
| 2026-09-15 | E1 | No Turborepo or Nx; root scripts fan out with `pnpm -r`. | Nine workspaces and no build graph to speak of — a task runner would be configuration without a payoff. Revisit if build times bite. |
| 2026-09-15 | E1 | Internal packages are source-only: `exports` points at `src/*.ts`, consumers depend on `workspace:*`. No tsconfig project references, no `paths` aliases. | One resolution mechanism for tsc, Next, tsx, tsup and Vitest. Project references would force `composite` plus `.d.ts` emit and a second dist-vs-src resolution path; `paths` teaches only tsc, leaving two mappings to drift. |
| 2026-09-15 | E1 | TypeScript pinned to 6.0.3, not 7.x. | typescript-eslint 8 refuses to run against the TS 7 native compiler API. The whole lint gate is worth more than the newer compiler. Revisit when typescript-eslint ships TS 7 support. |
| 2026-09-15 | E1 | `eslint-plugin-unicorn` dropped; import-x runs with its resolver-dependent rules off. | unicorn 74 crashes on the TS 6 API. import-x's resolver does not understand this toolchain, and `pnpm typecheck` is authoritative for unresolved imports anyway. Cost: no `import/no-cycle`. |
| 2026-09-15 | E1 | Next.js pinned to 15.x although 16 is available. | `CLAUDE.md` fixes the stack at Next 15 and says not to substitute. Not a case of an API contradicting the doc. |
| 2026-09-15 | E1 | Tenancy is AsyncLocalStorage plus a global Mongoose plugin, **fail-closed**. | Matches the wording of `docs/16`. A scoped-model factory can be bypassed by importing the model directly, misses `aggregate`/`bulkWrite`, and goes viral through helper signatures. ALS's one catastrophic failure — a lost store producing an unfiltered read — is neutralised by throwing instead. |
| 2026-09-15 | E1 | Exemption from scoping is declared per-schema as `{ tenancy: false }`, diffed against `TENANCY_EXEMPT_MODELS` by test. | A name-matched allow-list can be defeated by a typo; a declared one cannot, and the diff makes adding an exemption a reviewed act. |
| 2026-09-15 | E1 | `estimatedDocumentCount`, `$lookup`/`$unionWith`/`$graphLookup`/`$out`/`$merge`, and raw `db.collection()` are forbidden on tenant models. | None can be tenant-filtered. Enforced by a plugin throw, an ESLint `no-restricted-syntax` rule, and a grep test. |
| 2026-09-15 | E1 | `runWithTenant` resolves a thenable result inside the scope. | A Mongoose `Query` is lazy: returning one un-awaited would execute it after the scope exited. Found by the fail-closed rule throwing rather than by a leak. |
| 2026-09-15 | E1 | Global `sanitizeFilter` is off. | It wraps object-valued filters in `$eq`, breaking legitimate `{ $in: [...] }` use everywhere. Query injection is prevented where input enters instead: every body, query and param is Zod-parsed (`CLAUDE.md`). |
| 2026-09-15 | E1 | An operator expression on `accountId` is AND-merged with the scope rather than rejected. | `{ accountId: { $exists: true } }` is not a competing id. `$and` keeps both conditions, so a filter contradicting the scope yields the empty set instead of silently becoming a different query. |
| 2026-09-15 | E1 | New collections added to `docs/04`: `dataKeys`, `sessions`, `loginTokens`. | `docs/07` mandates a wrapped per-account DEK and a re-wrap job but gives them no home; server-side sessions and single-use tokens are required by the auth decision below. |
| 2026-09-15 | E1 | Wrapped DEKs live in their own collection, not on `accounts`. | Rotation needs several generations per account, and it keeps key material out of the document read on every request. |
| 2026-09-15 | E1 | Every wrap record carries `masterKeyId = sha256(key).slice(0,16)`, and `MASTER_KEY_PREVIOUS` is accepted for unwrapping. | Enables a zero-downtime master-key rotation with no window where existing ciphertext is unreadable. The id is derived, so it cannot drift from the key it names. |
| 2026-09-15 | E1 | Field-encryption AAD is `accountId\|collection\|field`. | Binds a ciphertext to its location: a blob moved to another field, document or account fails to authenticate even with full database write access. Free, and the docs were silent. |
| 2026-09-15 | E1 | Decryption returns a `Secret` wrapper, and encrypted paths are `select: false`. | Makes the safe path the default rather than relying on a redaction pattern catching a secret after someone decided to log it. |
| 2026-09-15 | E1 | Auth is hand-rolled with server-side sessions; no Auth.js. | The session must resolve `activeAccountId` and the membership role into the tenant context, and Auth.js's Mongo adapter writes `users` with the raw driver, bypassing the tenancy plugin. Revocation, immediate role-change propagation and account switching also rule out a stateless token. |
| 2026-09-15 | E1 | Session cookie is `_cn_sess`, not `_cn_sid`. | `docs/02` reserves `_cn_sid` and `_cn_uid` for the visitor widget; a collision between a visitor cookie and a dashboard session would be a real bug. |
| 2026-09-15 | E1 | CSRF requires a session-bound double-submit token **and** an Origin check, but only when a session exists. | Next 15 checks Origin for Server Actions, not route handlers. Either control alone is weak, and `SameSite=Lax` is forced by magic links. With no session there are no ambient credentials to forge, so requiring Origin there would only lock out non-browser clients. |
| 2026-09-15 | E1 | `APP_ENV` carries the deployment environment, separate from `NODE_ENV`. | `next start` forces `NODE_ENV=production`, so production-only env guards fired against the test harness. The build environment and the deployment environment are different things. |
| 2026-09-15 | E1 | E1 ships a frozen six-field `bots` stub. | `(accountId, slug)` is the only compound-unique-per-tenant key in the epic, and that shape is the classic cross-tenant leak. Without it the S2 gate would never exercise the bug it exists to catch. E3 and E6 may extend, never rename. |
| 2026-09-15 | E1 | `dek.rewrap` runs on the existing `reconcile` queue; no queue outside `docs/04` is invented. | The queue list is fixed by the data model. New background work becomes a new job name, not a new queue. |
| 2026-09-15 | E1 | Per-account concurrency is left as a Redis semaphore hook, not implemented. | BullMQ groups are a Pro feature. E3 is the first epic that needs the limit. |
| 2026-09-15 | E1 | Mailpit in the dev compose; `EMAIL_PROVIDER=console\|smtp\|resend`. | Resend has no local emulator, and a magic link that cannot be clicked in development is a daily tax. |
| 2026-09-15 | E1 | No `$jsonSchema` validators in migrations; every index created with an explicit name. | Mongoose and Zod already validate, and a validator would make every field addition a migration. Explicit names make `createIndex` idempotent and avoid the "same keys, different options" conflict. |
| 2026-09-15 | E1 | CI brings up `infra/docker-compose.ci.yml` instead of using GitHub `services:`; the replica-set member host is `localhost:27017`. | A service container accepts no post-start command, so `rs.initiate()` has nowhere to run. The driver resolves the *advertised* member host, which a runner cannot reach if it is the compose service name. |
| 2026-09-15 | E1 | The programmatic migration runner shells out to the same `pnpm` scripts CI runs. | migrate-mongo resolves migrations with a bare dynamic import, which reaches Node untransformed inside Vitest. Shelling out also means the test exercises the path that ships. |
| 2026-09-15 | E1 | MinIO images come from quay.io, not Docker Hub. | MinIO no longer publishes to Docker Hub; the Hub tags fail to pull. |
| 2026-09-15 | E1 | Coverage thresholds scoped to `packages/db` and `packages/core`. | `docs/18` asks for core/llm/db at 85%, but `packages/llm` is empty until E2. Its threshold is added then. |
| 2026-09-15 | E1 | External id codec is `<prefix>_<base64url(12-byte ObjectId)>`. | `CLAUDE.md` specifies ObjectIds internally exposed with prefixes. Not encryption: resistance to id enumeration comes from the tenancy filter answering 404, which S2 asserts on every route. |
| 2026-09-15 | E1 | Design tokens: muted text at neutral-600 and the accent at 48% lightness. | The initial values were ~4.0:1 against white, below the WCAG AA threshold for body text. axe found all 58 instances. |
| 2026-09-16 | E3 | ClamAV is required in production (`CLAMAV_HOST`) and optional in development/test. An unset host installs an allow-all scanner that logs a warning. | The compose service is a ~1 GB image behind the `full` profile. Forcing it on every `pnpm dev:up` would tax every contributor for a daemon only uploads need. Production refuses to boot without it so unscanned files cannot ship. |
| 2026-09-16 | E3 | Domain ownership is `sha256(accountId\|host)` presented as DNS TXT `_chatninja-verify.{host}` or `<meta name="chatninja-verify">`. No verification collection. | docs/05 I7 names DNS TXT or a meta tag and is silent on storage. A derived token cannot drift from the account that requested the override. |
| 2026-09-16 | E3 | File sources are created at `POST /api/v1/bots/:id/sources/upload` (multipart), not via the JSON create schema. | docs/05 requires ClamAV before parse and a MinIO key; a JSON body cannot carry the bytes. The JSON schema stays four types so a client cannot create a file source that points at nothing. |
| 2026-09-16 | E3 | Per-account crawl concurrency stays a Redis semaphore hook, still unimplemented. | BullMQ groups remain Pro-only. The DomainLimiter already caps per-host concurrency at 4; the account cap can wait until a customer hits it. |
| 2026-09-16 | E3 | Polyfill `worker_threads.markAsUncloneable` as a no-op on Node 20. | undici 8.0.3+ calls it at module load (nodejs/undici#5024); Node 20.20 does not export it. Pinning 8.0.2 broke Qdrant's fetch (`invalid onRequestStart`). The polyfill lets jsdom and Qdrant share undici 8.10. |
| 2026-09-16 | E4 | Chat is a public route; tenant scope is the *bot's* account, resolved with skipTenancy then `runWithTenant`. | Widget visitors have no dashboard session. Origin allow-list is the widget control; an empty list allows any origin so local tests and the playground work. |
| 2026-09-16 | E4 | `bots` E1 frozen paths stay; E4 adds chat fields (`strictness`, `fallbackText`, `contentVersion`, keys, cache). Meta test now asserts subset, not exact equality. | docs/04 says later epics extend the stub and must not rename the six. Exact equality blocked retrieval. |
| 2026-09-16 | E4 | `(accountId, clientMsgId)` unique index uses `partialFilterExpression: { clientMsgId: { $type: 'string' } }` rather than `sparse: true`. | docs/04 says unique sparse. Mongo still indexes stored `null` under sparse unique, so a second untagged message per account would collide. |
| 2026-09-16 | E5 | The Slack incoming-webhook URL is stored encrypted under the account DEK as `bots.slackWebhookSecret` (`select: false`), not as the plain `handoff.slackWebhookUrl` field docs/04 lists. `handoff.slackEnabled` is the boolean the dashboard reads. | The URL is a bearer credential: anyone holding it can post into the customer's workspace. docs/04 is amended. The S1 meta-test now polices the path by name, so the control cannot be dropped later. |
| 2026-09-16 | E5 | The HMAC identity secret lives on `accounts`, not on `bots`. | docs/08 § Identity says "the bot's identity secret"; docs/09 § Settings → Identity puts the screen at account level. A customer signs one address for every bot they run, so account level is the shape that matches use. docs/08 is amended. |
| 2026-09-16 | E5 | `aiSuppressed` is not a separate field. `conversation.state === 'handoff'` is the single source of truth. | docs/04 lists both. Two flags that must always agree is a bug waiting to happen, and every read path already consults `state`. |
| 2026-09-16 | E5 | The handoff request trigger is keyword/phrase matching only. The mini-model check docs/10 specifies is not implemented. | It would cost the customer a provider call on every turn that is *not* obviously a handoff. The failure mode of the cheap version is a visitor who rephrases once; the failure mode of the expensive version is a bill. The phrase list requires a request verb beside the noun, so "is this run by a human?" no longer triggers. |
| 2026-09-16 | E5 | The handoff notification summary is extractive (first and last visitor message), not model-generated. | docs/10 § AI summary specifies a mini-model call on the customer's key. A handoff is exactly the moment that key may be the thing that is broken, and a notification that fails because the provider is down is worse than one without a prose summary. |
| 2026-09-16 | E5 | The widget's public routes live under `/api/v1/chat/*` (`config`, `feedback`, `lead`). | That prefix is already CSRF-exempt, and the exemption's stated condition — "a per-bot origin allow-list instead" — is exactly what `withPublicBot` applies to all of them. A new prefix would mean a new exemption to justify. |
| 2026-09-16 | E5 | Widget routes send `Access-Control-Allow-Origin: *` and never allow credentials. | A preflight carries no body and therefore no bot id, so CORS cannot be the access control. The per-bot allow-list on the request itself is (W5). With no credentials, a permissive header grants a caller nothing it could not get from a server. |
| 2026-09-16 | E5 | A fallback answer is never written to the answer cache. | Caching it pins "I don't know" to that question for `ttlHours` and, worse, hides the double-fallback handoff trigger behind a cache hit that returns before the check runs. |
| 2026-09-16 | E5 | The visitor session id is resolved inside the lazy `chat.js` bundle, not in the loader. | Cookie plus localStorage handling is ~1 KB of the loader's 8 KB budget (W4) and the id is not needed until the first request. |
| 2026-09-16 | E6 | Dashboard screens read through `/api/v1` from the client rather than through server loaders. | Each loader must open its own tenant scope, and the S1 gate pins the list of files allowed to call `runWithTenant`. Two loaders and one API is a far smaller reviewable surface than twenty loaders. |
| 2026-09-16 | E6 | The `retrieval` SSE event (the Playground's "why this answer") is emitted only for a caller holding a dashboard session. | It carries knowledge-base text that was retrieved and deliberately NOT cited. A widget visitor has no business seeing content the bot chose not to say. |
| 2026-09-16 | E6 | The Embed tab's live preview is a route under a layout-free route group, not an `srcdoc` iframe. | `srcdoc` gives the frame an opaque origin, so it sends `Origin: null`, which the per-bot allow-list correctly refuses — the preview would go blank exactly when a customer configures an allow-list. |
| 2026-09-16 | E6 | Semantic colours gained `-text` variants (`--cn-success-text`, `--cn-warning-text`, `--cn-danger-text`). | The originals were tuned as fills. Used as text they measured as low as 2.53:1 against white; axe caught it. A fill colour and a text colour are not the same requirement. |
| 2026-09-16 | E6 | The bots list omits the "conversations 7d" column docs/09 specifies. | It needs a per-bot aggregation over `messages` that no index supports, and the number is meant to come from the `statsDaily` rollups E17 introduces. A wrong column is worse than an absent one. |
| 2026-11-14 | E3 | File storage is a provider adapter selected by `STORAGE_PROVIDER` (`cloudinary` default, `r2`, `s3`). Cloudinary stores uploads as private `raw` `authenticated` assets; R2 and S3 share one S3-API implementation and the `S3_*` variables. | Founder asked to launch on Cloudinary and switch to R2/S3 without code changes. Supersedes MinIO-only storage in docs/02. Object keys are unchanged across backends, but existing files do not move on a switch, so migrate them before flipping the variable. Cloudinary credentials are enforced at boot only in production. |
| 2026-11-20 | Platform | Upgraded to Next.js 16.4.6 (React 19.3.1) and Node 24.14.0 (`.nvmrc`, `engines`, `@types/node` ^24). Supersedes "Next.js 15 / Node 20" in CLAUDE.md. | Founder request. Consequences: `middleware.ts` is now `proxy.ts` (Node runtime only; still cookie-shape checks, still must not import `@chatninja/db`, ESLint rule and S1 test repointed); the `eslint` option is removed from next.config; the webpack `extensionAlias` block is removed so `next build` uses Turbopack, as `next dev` already did; `next dev` no longer needs `--turbopack`. Verified: typecheck, lint, 440 unit tests, `next build`. Integration, security and e2e suites need Docker and were not run. |

## 2026-12-13 — Integration suites accept any replica-set name

The global setup and `connect.int.test.ts` required the set to be named `rs0`. That is true of the
local Docker Mongo, not of Atlas (`atlas-…-shard-0`). What the suites depend on is a writable
primary in a replica set (transactions, change streams), so both checks now assert exactly that.

## 2026-12-22 — Live chat ships on polling, before the Socket.IO service

Founder asked for a plain message system: the visitor writes, a person replies, and an email goes
out if nobody does.

- **Transport.** The widget and the inbox ask for everything after the last `seq` they hold, the
  fallback docs/12 already specifies. The visitor side is `POST /api/v1/chat/events`, so the visitor
  id stays out of URLs and logs. Delay is about 3 s with the panel open and 15 s with it closed.
  `apps/realtime` is still a placeholder; sockets can replace the timer without changing the data.
- **`bot.aiEnabled` moved up from v1.1 and is off by default.** Founder: no AI chat, only people.
  A bot without the field counts as off. The AI is hidden rather than deleted, so this is
  reversible. It supersedes "AI first" in CLAUDE.md and docs/02 until the founder says otherwise. The states stay `open | handoff | closed`; an agent reply sets `handoff`, which already
  suppresses the AI.
- **`seq` is assigned and the message inserted in one transaction.** Otherwise a poll could see
  `seq` 6 before 5 was committed, advance past it, and never fetch 5.
- **The unanswered alert is a delayed job guarded by `conversations.pendingAlertSeq`.** The field
  makes sure one job is queued per wait, and clearing it (reply, close) is the cancellation.
- **With no handoff addresses, the alert goes to the account owner.** An alert with no recipient
  would be a message silently dropped.

## 2026-12-22 — Redis is optional for live chat

Founder: Redis is not needed. An empty `REDIS_URL` now runs live chat on MongoDB alone: counters in
memory, no queues, and a 15-second sweep over `pendingAlertSeq` in place of delayed jobs. This holds
for one web process and one worker. Several instances, and the AI pipeline, still need Redis, so
the stack in CLAUDE.md is unchanged for them.

## 2026-12-23 — The AI code is deleted, not hidden

Founder: keep only what the messaging system needs. This replaces the 2026-12-22 choice to hide the AI
behind `aiEnabled`, and supersedes the AI rules in CLAUDE.md (BYOK, citations, Qdrant, crawl workers) and
docs/05, 06 and 07, which stay as history. The last commit with the AI code is `f448206`.

Migrations are kept, so a new database still creates the old, empty AI collections. No migration drops
them: that would delete customer data, which nobody asked for.

## 2026-12-30 — Files in chat

Founder asked for clients to be able to send files. Built to the recommendations in
`File-Image-Upload-Plan-Bangla.pdf`.

- **Cloudinary only, plus `local` for development.** The S3/R2 backend removed on 2026-12-23 was not
  brought back; `FileStore` is where it would go.
- **The browser uploads straight to storage.** Netlify caps a request body below the size of a phone
  photo. The server reads the stored file afterwards and decides.
- **`raw` + `private` assets.** Stored byte for byte and readable only through a signed link with an
  expiry. Cloudinary counts such a download as twice the bandwidth.
- **10 MB, not 20.** Cloudinary's free plan refuses more.
- **Production is images only without ClamAV.** docs/16 requires a scan. An image has its first bytes
  checked and is only ever shown as an image; a document can carry malware.
- **Not done:** a retention job. `retentionDays` can be set, but nothing deletes old conversations, and
  so nothing deletes their files either.
