# Chat Ninja

AI support that hands off to your team. Pay once. Unlimited seats. Your own key.

`docs/` is the specification and it is authoritative — start at
[`docs/00-README.md`](docs/00-README.md), then [`docs/19-build-plan.md`](docs/19-build-plan.md).
[`CLAUDE.md`](CLAUDE.md) carries the product rules and the working protocol.

## Non-negotiables

1. **BYOK.** Every model call uses the customer's key. We never proxy inference except the
   50-message trial key.
2. **Pay once.** Nothing is metered by messages, seats, resolutions or branding.
3. **Unlimited seats.** There is no seat counter that blocks, anywhere.
4. **Citations or fallback.** A grounded answer carries citations; under Strict, below
   threshold means the fallback, never a guess.
5. **Tenant isolation.** Every collection has `accountId`, every query filters by it. A
   cross-tenant read is a Sev-1 bug.
6. **Retrieved text is untrusted.** It is labelled as data in prompts; non-GET tools need
   confirmation.
7. **Never drop a message.** Server `seq`, `clientMsgId` idempotency, delta replay.

## Getting started

```bash
pnpm install
cp .env.example .env                    # the defaults work for local development
pnpm dev:up                             # Mongo (rs0), Redis, Qdrant, MinIO, Mailpit
pnpm db:migrate
pnpm db:seed
pnpm --filter @chatninja/widget build   # widget bundles, served at /widget/v1/*
pnpm dev                                # web on :3000, worker on :3001
```

Sign in at http://localhost:3000/login as `owner@acme.test`. Magic-link emails are at
http://localhost:8025 (Mailpit).

`pnpm dev:reset` tears the volumes down and rebuilds from scratch.

### Getting a bot to actually answer

Chat Ninja runs on **your** AI key — it never pays for inference (`CLAUDE.md` rule 1), so a
fresh account needs keys before a bot can do anything.

1. **Settings → Keys** — add a chat key and an **embedding** key. The embedding key is not
   optional: the 50-message trial key deliberately does not cover embeddings, so without one
   nothing can be indexed.
2. **Bots → New bot** — pick a template, attach both keys.
3. **Sources** — add your website. The page updates itself while it indexes.
4. **Playground** — ask something your site covers. The panel beside it shows every chunk
   that was retrieved and its score, including the ones the answer did not cite.
5. **Settings → Status: published**, then **Embed** for the snippet to paste on your site.

## Layout

```
apps/web        Next.js: dashboard, API routes, hosted bot pages, inbox
apps/widget     Preact widget and the $cn SDK            (contract only until E5)
apps/worker     BullMQ workers: crawl, parse, embed, notify, reconcile
apps/realtime   Socket.IO server                         (health only until E9)
packages/db     Mongoose models, the tenancy plugin, migrations, seed
packages/core   vault, queue, email, audit, entitlements, domain config
packages/llm    provider adapters                        (contract only until E2)
packages/shared types, Zod schemas, env, logger, redaction, RBAC, constants
infra/          docker-compose files, mongo/minio init, ops scripts
tests/          integration, security (S1/S2) and e2e suites
docs/           the specification
```

## Checks

```bash
pnpm lint && pnpm typecheck && pnpm test   # the gate before every commit
pnpm test:int                              # integration; needs pnpm dev:up
pnpm test:sec                              # S1 and S2, against a real next start
pnpm test:e2e                              # Playwright, including axe AA
```

`pnpm test:sec` is the epic gate. **S1** asserts a provider key never reaches a log line or
an API response; **S2** fuzzes every route with another account's ids. Both enumerate routes
automatically, so a route added later is covered by a suite written earlier — and an
unmapped dynamic segment fails the suite rather than skipping the route.

## Two things worth knowing before you write code

**Never query a tenant model outside a tenant context.** `withApi` (route handlers), a
server loader (pages), or `defineProcessor` (jobs) open it for you. The plugin throws rather
than running an unfiltered query, so a mistake is a loud crash, not a silent leak. Work that
genuinely spans tenants declares itself with `runAsSystem(reason)`.

**Never handle a decrypted secret as a string.** `decryptField` returns a `Secret`; call
`.reveal()` at the point of use and nowhere earlier. Everything else about it prints as
`[redacted]`.

## Status

Per-epic status is in [`docs/STATUS.md`](docs/STATUS.md); decisions that the specification
did not already settle are appended to [`docs/DECISIONS-LOG.md`](docs/DECISIONS-LOG.md).
