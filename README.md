# Chat Ninja

Live chat between your website's visitors and your team. Pay once. Unlimited seats.

`docs/` is the specification and it is authoritative — start at
[`docs/00-README.md`](docs/00-README.md), then [`docs/19-build-plan.md`](docs/19-build-plan.md).
[`CLAUDE.md`](CLAUDE.md) carries the product rules and the working protocol.

## Non-negotiables

1. **Pay once.** Nothing is metered by messages, seats, resolutions or branding.
2. **Unlimited seats.** There is no seat counter that blocks, anywhere.
3. **Tenant isolation.** Every collection has `accountId`, every query filters by it. A
   cross-tenant read is a Sev-1 bug.
4. **Never drop a message.** Server `seq`, `clientMsgId` idempotency, delta replay.

## Getting started

```bash
pnpm install
cp .env.example .env                    # the defaults work for local development
pnpm dev:up                             # Mongo (rs0), Redis, Mailpit
pnpm db:migrate
pnpm db:seed
pnpm --filter @chatninja/widget build   # widget bundles, served at /widget/v1/*
pnpm dev                                # web on :3000, worker on :3001
```

Sign in at http://localhost:3000/login as `owner@acme.test`. Magic-link emails are at
http://localhost:8025 (Mailpit).

`pnpm dev:reset` tears the volumes down and rebuilds from scratch.

### Trying the chat

Create a bot, paste the snippet from **Embed** on a page (or open the test chat), send a message, and
answer it from **Conversations**.

## Layout

```
apps/web        Next.js: dashboard, API routes, hosted bot pages, inbox
apps/widget     Preact widget and the $cn SDK
apps/worker     unanswered-message email, encryption key rotation
packages/db     Mongoose models, the tenancy plugin, migrations, seed
packages/core   vault, queue, email, audit, entitlements, domain config
packages/shared types, Zod schemas, env, logger, redaction, RBAC, constants
infra/          docker-compose files, mongo init, ops scripts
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

`pnpm test:sec` is the epic gate. **S1** asserts a stored credential never reaches a log line or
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
