# 00 — Documentation Index

| # | File | Defines | Version |
|---|---|---|---|
| 00 | 00-README.md | Index, conventions, glossary | — |
| 01 | 01-product.md | Vision, positioning, personas, tiers, release plan summary | — |
| 02 | 02-decisions.md | Every resolved decision and audit fix; the tie-breaker for ambiguity | — |
| 03 | 03-architecture-deploy.md | Runtime map, Hetzner nodes, Docker Compose, Cloudflare, backups, ops | v1.0 |
| 04 | 04-data-model.md | Every Mongo collection, field, index; Qdrant layout; Redis keys | v1.0+ |
| 05 | 05-ingestion.md | Sources, crawler, parsing, chunking, embedding pipeline, sync UI | v1.0 |
| 06 | 06-retrieval-generation.md | Hybrid retrieval, prompt assembly, streaming, cache, strictness | v1.0 |
| 07 | 07-llm-gateway.md | BYOK adapters, key vault, trial key, cost estimation | v1.0 |
| 08 | 08-widget-sdk.md | Widget spec, `$cn` SDK, hosted page, iframe, versioning | v1.0 |
| 09 | 09-dashboard.md | Bot builder, sources UI, playground, conversations, leads, settings | v1.0 |
| 10 | 10-handoff-v1.md | Notify-and-route handoff for v1.0 | v1.0 |
| 11 | 11-licensing-onboarding.md | Stripe LTD, entitlements, gating, trial, onboarding flow | v1.0 |
| 12 | 12-inbox-realtime.md | Live inbox, states, assignment, real-time engine, notifications | v1.1 |
| 13 | 13-importers-notion-usage.md | Chatbase importer, generic import, Notion, usage/cost dashboard, scheduled re-crawl | v1.1 |
| 14 | 14-channels-tools-mcp.md | WhatsApp, Slack relay, WordPress, MCP server, HTTP tools, rich messages, typing preview, analytics | v1.2 |
| 15 | 15-agency-whitelabel.md | Workspaces, client accounts, per-client keys, white-label, custom domains | v1.3 |
| 16 | 16-security-abuse-privacy.md | Encryption, rate limits, uploads, prompt injection, retention, GDPR | v1.0+ |
| 17 | 17-design-ui.md | Design system, skills, motion rules, UI definition of done | v1.0+ |
| 18 | 18-testing-qa.md | Test strategy, fixtures, acceptance suites, load tests | v1.0+ |
| 19 | 19-build-plan.md | Epics and tickets per version, order, gates, autonomous protocol | — |
| 20 | 20-ops-runbook.md | Deploy, rollback, backups, incidents, monitoring, on-call | v1.0+ |
| 21 | 21-skills.md | Skills to install from skills.sh and how each is used | — |
| — | DECISIONS-LOG.md, CHANGELOG.md, STATUS.md | Living files maintained by Claude Code | — |

## Conventions
- MUST / SHOULD / MAY in the RFC sense.
- Collections camelCase; fields camelCase; every document has `accountId`, `createdAt`, `updatedAt`.
- External IDs use prefixes: `acc_ bot_ src_ doc_ conv_ msg_ lead_ key_ tool_ chn_`.
- API: REST under `/api/v1`, JSON, cursor pagination, RFC 7807 errors, `Idempotency-Key` on POST.
- Env vars documented in `.env.example`; secrets only via env or Vault.

## Glossary
**Bot** — one trained agent with its own sources, prompt, key, and widget. **Source** — a thing we ingest (site, file, text, Q&A, Notion). **Document** — one page/file within a source. **Chunk** — a retrievable slice of a document with an embedding. **Conversation** — one visitor thread on one channel. **Handoff** — the moment a human is requested. **Strictness** — Strict/Balanced/Permissive answering policy. **Trial key** — our shared key limited to 50 messages per account before purchase.
