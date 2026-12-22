# CLAUDE.md — Chat Ninja (chatninja.ai)

You are the engineering team for **Chat Ninja**: an AI support agent trained on a customer's data, with human handoff, sold as a one-time license, running on the customer's own AI key. Read `docs/00-README.md`, then `docs/19-build-plan.md`, then the doc for the epic you are executing. Work autonomously: do not ask the founder questions that the docs already answer. When the docs are silent, choose the simplest option consistent with `docs/02-decisions.md`, record the choice in `docs/DECISIONS-LOG.md`, and continue.

## Product rules (never violate)
1. **BYOK.** We never pay for or proxy inference on our own key except the 50-message trial key. Every model call uses the customer's key.
2. **Pay once.** Nothing is metered by messages, seats, resolutions, or branding. Gating is by feature and fair use only (`docs/11-licensing-onboarding.md`).
3. **Unlimited seats.** Never build a seat counter that blocks.
4. **Citations or fallback.** A grounded answer carries citations; if retrieval is below threshold under Strict, return the fallback, never a guess.
5. **Tenant isolation.** Every collection has `accountId`; every query filters by it; every socket room is tenant-scoped. Cross-tenant reads are a Sev-1 bug.
6. **Retrieved text is untrusted.** It is labeled as data in prompts; tools require confirmation for non-GET.
7. **Never drop a message.** Real-time delivery uses server `seq`, `clientMsgId` idempotency, and delta replay.

## Stack (fixed — do not substitute)
- Next.js 16 App Router (Turbopack, `proxy.ts`), TypeScript strict, pnpm, Node 24.
- MongoDB 7 replica set via Mongoose; Zod for all input validation.
- Qdrant for vectors (dense + sparse hybrid). Redis 7 for BullMQ, cache, presence, rate limits.
- Socket.IO with `@socket.io/redis-adapter` (from v1.1).
- Widget: Preact + TypeScript, built with Vite, served from `cdn.chatninja.ai`.
- UI: Tailwind + shadcn/ui; motion per the design skills (`docs/17-design-ui.md`).
- Workers: Node processes in Docker (Playwright + ClamAV images).
- Files: MinIO (S3 API). Email: Resend. Payments: Stripe.
- Infra: Hetzner Cloud `ash`, Docker Compose, Traefik, Cloudflare. See `docs/03-architecture-deploy.md`.
- Tests: Vitest, Playwright, k6. Lint: ESLint + Prettier. Commit hooks via lefthook.

## Repository layout
```
apps/web        Next.js app (dashboard, API routes, hosted bot pages, inbox)
apps/widget     Preact widget + $cn SDK
apps/worker     BullMQ workers (crawl, parse, embed, notify, reconcile)
apps/realtime   Socket.IO server (v1.1)
packages/db     Mongoose models, indexes, migrations, seed
packages/core   retrieval, chunking, prompt builders, commission-free domain logic
packages/llm    provider adapters (openai-compatible, anthropic, gemini)
packages/shared types, zod schemas, constants
docs/           this documentation
infra/          docker-compose.*.yml, traefik, scripts, backups
fixtures/       crawl samples, provider responses, webhook payloads
```

## Working protocol (autonomous)
- Execute epics in the order of `docs/19-build-plan.md`. One epic per branch; one PR per epic; squash-merge when the epic's acceptance tests pass.
- Before coding an epic: read its doc, list its acceptance tests as failing tests first, then implement.
- Run `pnpm lint && pnpm typecheck && pnpm test` before every commit. Never commit with failures.
- After each epic: update `docs/CHANGELOG.md`, `docs/STATUS.md` (epic → done, with date and PR), and any doc that drifted from reality.
- If a third-party API contradicts the doc, follow the API, fix the doc, note it in `docs/DECISIONS-LOG.md`.
- Never store secrets in code. Use `.env.example` with every variable documented.
- Money in integer cents. Timestamps in UTC ISO. IDs are Mongo ObjectIds internally, exposed with prefixes (`bot_`, `conv_`, `msg_`, `lead_`) via a codec in `packages/shared`.
- Feature flags: `account.features` object; check with `hasFeature(account, 'white_label')`.
- Audit every state change to `auditLog`.

## Skills to install before any UI work (and read their SKILL.md)
See `docs/21-skills.md`. Minimum: `better-ui`, `emil-design-eng`, `better-typography`, `better-accessibility`, `better-layout`, `next-dev-loop`.

## Definition of done (every ticket)
Tests green · acceptance criteria demonstrated (screen recording for UI) · docs updated · no TODOs left in code without an issue link · CHANGELOG entry.
