# 18 — Testing and QA

## Layers
1. Unit (Vitest): chunking, prompt assembly, citation parsing, strictness thresholds, cost estimation, encryption, rate limiter, state machine (v1.1), routing (v1.1), mappers (v1.1 importer), channel normalizers (v1.2).
2. Contract tests: each LLM adapter against recorded fixtures (`fixtures/llm/<provider>/*.json`) + a mock server; each channel adapter against provider payload fixtures.
3. Integration (Docker: Mongo rs0, Redis, Qdrant, MinIO): source → chunks → Qdrant → retrieval → answer; handoff notifications; licensing webhooks; purge; reconciliation.
4. E2E (Playwright): onboarding flow, builder, playground, embed on a sample site, widget chat + lead + handoff; inbox flows (v1.1) with two agent sessions.
5. Real-time (v1.1): Socket.IO test harness with 2 pods + Redis; ordering, replay, isolation fuzz; k6 for 5k sockets.
6. Load: k6 on `/api/v1/chat` (mock provider) 200 concurrent streams per node; crawl throughput.
7. Security: cross-tenant fuzz on all routes; secret-leak grep; EICAR upload; prompt-injection red-team set (`fixtures/redteam/*.md`).
8. Sandbox nightly (staging): real OpenAI/Anthropic/Gemini calls with a test key; Stripe test mode purchase; Resend test emails.

## Fixtures
- `fixtures/sites/`: static site (200 pages), JS-rendered site, PDF set, CSV set.
- `fixtures/qa/`: 50-question sets per template with expected pass criteria.
- `fixtures/llm/`: streamed responses per provider incl. errors (401, 429, timeout).
- `fixtures/chatbase/`: API responses for importer.
- `fixtures/whatsapp|slack/`: inbound payloads.

## Definition of done (per epic)
All acceptance tests in the epic's doc implemented and green · coverage ≥ 85% on core/llm/db · no cross-tenant leak · axe AA on touched UI · CHANGELOG + STATUS updated.

## Release checks
Migrations reversible · feature flags default off · staging sandbox suite green · rollback rehearsed.
