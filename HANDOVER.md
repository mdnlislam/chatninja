# Handover

Updated 2026-09-16, at the close of E6. `docs/` is the specification and remains
authoritative; this file is the state of play and the things that will bite you.

Read in this order: `CLAUDE.md` → `docs/00-README.md` → `docs/19-build-plan.md` → the doc
for the epic you are starting → `docs/DECISIONS-LOG.md`.

---

## Where the work is

E1–E6 are done. Every acceptance gate they define is green, and `docs/STATUS.md` lists each
one with the file that proves it.

| Branch    | State                                                                     |
| --------- | ------------------------------------------------------------------------- |
| `main`    | Behind. Nothing has been merged, and nothing has been pushed to a remote. |
| `epic/E5` | **Current.** Contains E1–E6. Branch from here to get everything.          |

What exists, end to end: a customer signs up, adds their provider keys, creates a bot from a
template, points it at their website, watches it index, tries it in a playground that shows
why it answered the way it did, themes the widget, copies a snippet, and gets conversations,
leads and handoff notifications back. That is the day-one milestone in `docs/19`.

What does not exist: **payment**. `account.tier` and `account.features` are written by the
seed and by hand. Everything they gate is enforced and tested; E7 is the purchase flow, not
the enforcement.

---

## Start here: getting it running

```bash
pnpm install
cp .env.example .env          # defaults work for local development
pnpm dev:up                   # Mongo (rs0), Redis, Qdrant, MinIO, Mailpit
pnpm db:migrate
pnpm db:seed
pnpm --filter @chatninja/widget build   # the widget bundles; served at /widget/v1/*
pnpm dev                      # web :3000, worker :3001
```

Sign in at <http://localhost:3000/login> as `owner@acme.test` — click **Email me a sign-in
link**, then open Mailpit at <http://localhost:8025> and click the link. Magic link works;
the seed sets no passwords.

Then, to get a bot actually answering:

1. **Settings → Keys.** Add a chat key and an **embedding** key. The embedding key is not
   optional: the trial key deliberately does not cover embeddings (`docs/02`), so without
   one nothing can be indexed and every crawl ends at `embed` with "This bot has no AI key
   connected".
2. **Bots → New bot.** Pick a template; attach both keys.
3. **Sources.** Add a website. The page polls while it indexes.
4. **Playground.** Ask something the site covers. The right-hand panel shows every chunk
   retrieved and its score, including the ones that were not cited.
5. **Settings → Status: published**, then **Embed** for the snippet.

Verify the checkout:

```bash
pnpm lint && pnpm typecheck && pnpm test   # the gate CLAUDE.md requires before every commit
pnpm test:int                              # integration; needs pnpm dev:up
pnpm test:sec                              # S1 and S2, against a real next start
pnpm test:e2e                              # Playwright: auth, dashboard, widget, axe AA
```

All five are green at the tip of `epic/E5`.

---

## Things that will bite you

These each cost real time. They are already solved — do not re-solve them, and do not undo
them.

**Never query a tenant-scoped model outside a tenant context.** `withApi` (route handlers),
a server loader (pages) or `defineProcessor` (jobs) open it. The Mongoose plugin is
fail-closed: it _throws_ rather than running an unfiltered query, so a mistake is a loud
crash, not a silent leak. Work that genuinely spans tenants declares itself with
`runAsSystem(reason)`.

**A visitor-facing route goes through `lib/bots/publicBot.ts`, and only that.** It resolves
the bot unscoped, applies the per-bot origin allow-list, and re-enters `runWithTenant` on the
bot's account. The S1 layer-4 snapshot pins the list of files allowed to call
`runWithTenant`; routing every widget route through one door is what keeps that list short
enough to review.

**Lazy evaluation escapes the tenant scope — three times now.** A Mongoose `Query` does not
execute until awaited, and an async generator's body does not run until the first `next()`.
Both therefore run _after_ `runWithTenant` returns if you hand the unexecuted thing back.
`runWithTenant` resolves thenables inside the scope, and `bindToTenant` exists for streams.

**An SSE handler cannot report an error with an HTTP status.** By the time the stream's
`pull` runs, the 200 and the headers are already on the wire, so a throw severs the
connection and the widget waits forever on a stream that will never produce anything. Every
failure inside a chat turn must become an `error` EVENT. The route has a catch-all that
turns an unexpected one into the same shape; keep it.

**Never handle a decrypted secret as a string.** `decryptField` returns a `Secret`; call
`.reveal()` at the point of use and nowhere earlier.

**Indexes live in migrations, and the schema must declare the same index with the same
name.** `packages/db/src/migrations/indexes.int.test.ts` runs every migration on a clean
database and asserts `diffIndexes()` is empty for every model. `autoIndex` is false in
development too, deliberately, so the two cannot drift. A new model must be added to
`MODELS_WITH_MIGRATIONS` there and to the compiled-model list in `models.meta.test.ts`.

**A route module may only export route handlers and Next's config fields.** A helper
constant exported from a `route.ts`, or a hook exported from a `layout.tsx`, fails the
build with a confusing type error. Both happened; both are now in their own modules.

**`next start` forces `NODE_ENV=production`**, and the env schema's production guards then
demand `COOKIE_DOMAIN`, `SENTRY_DSN` and `CLAMAV_HOST`. Any harness that runs it must set
`APP_ENV=test` — `tests/setup/app-server.ts` and `playwright.config.ts` both do.

**The worker loads the root `.env` itself** (`apps/worker/src/env.ts`). Next does it for the
web app in `next.config.ts`; the worker has no equivalent hook, and without this it starts
with no database URL and dies on its first `env()` call while the web app keeps running —
so every job queues forever and nothing says why.

**Next.js 16 / Node 24:** the request proxy is `apps/web/src/proxy.ts` (was `middleware.ts`). Relative imports inside `packages/` and `apps/worker/` are **extensionless** —
a `.js` specifier resolves under webpack but not Turbopack, which broke `next dev` while
`next build` passed. In `apps/web` use the `@/` alias.

**Do not run `pnpm build` while `pnpm dev` is running** — same `.next`, corrupted dev server.

---

## The security gates

`pnpm test:sec` decides whether an epic ships. It runs against a real `next start`, not
in-process handlers, because middleware, cookie parsing and serialization are where leaks
hide.

- **S1** — a provider key must never reach a log line or an API response. Four layers:
  property tests over the redactor, a canary-based log check that also asserts `[redacted]`
  appeared, every GET route checked in five encodings, and static invariants over who reads
  `MASTER_KEY`, who imports the crypto primitives, and who calls `runWithTenant`.
- **S2** — cross-tenant fuzz. Routes are discovered by walking the App Router tree, so a
  route added later is fuzzed by a suite written earlier.

Three things in S2 fail loudly rather than skipping, all deliberately:

- an **unmapped dynamic segment** — add a resolver to `tests/security/route-params.ts`;
- a probe that gets **400 `validation_failed`** — the handler was never reached, so nothing
  about tenancy was tested. Add a schema-valid body to `PROBE_BODIES`, never a looser
  assertion;
- a new `runWithTenant` caller — update the inline snapshot in `s1-secret-leak.spec.ts`, and
  say why in the comment above it.

---

## One thing worth repeating

Commit `ce05e5b` fixed nine real holes found by pointing a **different model** at the tenancy
plugin and the vault. Four were Sev-1 cross-tenant writes, and they shared a shape: the
filter was correctly scoped in every case, so nothing read across tenants — the attack was
pushing a row the caller _already owns_ into the victim's account. Every test written up to
that point asked "can A read B?" and none asked "can A write into B?", because that was the
frame of whoever wrote the plugin, and the tests inherited it.

E5 and E6 found the same pattern in a different place. The S2 fuzz had been sending one
generic body to every route, so any route with a stricter schema answered 400 before the
handler ran — the cross-tenant path was never exercised at all, and the suite passed for the
wrong reason. A gate that can pass vacuously is worse than no gate, because it is trusted.

Run one adversarial pass from a second model per epic — on the Stripe webhook verification
and entitlement gating in E7, on the deployment's secret handling in E8. Verify every finding
against the code before accepting it: three of that first run's twelve were wrong or already
handled.

---

## What was never done

- Nothing is pushed to a remote; there is no GitHub repo, and `.github/workflows/ci.yml` has
  never run.
- No infrastructure: no Hetzner, no Cloudflare, no domain, no Resend, no Sentry, no Stripe.
  E7 needs Stripe test keys; E8 needs the rest.
- The `docker` CI job is a placeholder; E8 introduces the Dockerfiles.
- `apps/realtime` holds a health endpoint only (E9 owns it).
- `packages/llm` has adapters for chat and embeddings; no reranking, no tool calling.
- `bot.guardrails.blockedTopics` is stored and editable, but the classifier prompt that
  consumes it is not written — the field currently has no effect. `docs/STATUS.md` lists the
  rest.
