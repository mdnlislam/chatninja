# 19 — Build Plan (autonomous execution)

## Protocol
1. Read `CLAUDE.md`, `00-README.md`, `02-decisions.md`, this file, and the epic's doc.
2. Create branch `epic/<id>`; write the epic's acceptance tests first (failing); implement; make them pass; lint/typecheck/test green.
3. Update `CHANGELOG.md`, `STATUS.md`, drifted docs; log any decision in `DECISIONS-LOG.md`.
4. Open PR titled `E<id>: <name>`; self-review against the doc's acceptance list; squash-merge.
5. Do not start the next phase until the phase gate passes. Do not ask the founder unless a decision changes pricing, scope, or third-party spend.

## Phase 1 — v1.0 Launch (≈6 weeks, 2 devs)
| Epic | Doc | Tickets | Gate |
|---|---|---|---|
| E1 Foundation | 03, 04, 16 | monorepo, Next app, Mongoose models + migrations + seed, auth (magic link + password), accounts/memberships/roles, tenancy plugin + fuzz test, encryption + key vault, BullMQ worker skeleton, Docker dev compose, CI | S1, S2 |
| E2 LLM gateway | 07 | adapters (openai-compatible, anthropic, gemini), streaming, verify, models table, cost estimate, trial key, usageEvents | G1–G3 |
| E3 Ingestion | 05 | crawler (undici + Playwright), sitemap/robots, extraction, dedupe, file parsers, Q&A/text, chunking, embeddings, Qdrant upsert, progress SSE, fair-use, delete, BYO crawler | I1–I7 |
| E4 Retrieval + chat | 06 | hybrid query, strictness, prompt assembly, streaming endpoint, citations, memory, cache, error mapping, rate limits + Turnstile | R1–R6, S4 |
| E5 Widget + SDK | 08, 17 | loader, chat bundle, shadow DOM, theming, streaming UI, citations, feedback, lead form, session, `$cn` API, hosted page, iframe, CDN pipeline, a11y | W1–W5 |
| E6 Dashboard | 09, 17 | bots CRUD, sources UI, behavior editor, playground with "why", embed/theme editor, conversations + leads views, settings (account/team/keys/identity), empty states | D1–D3 |
| E7 Handoff v1 + licensing + onboarding | 10, 11 | triggers, Slack/email notify, handoff card, leads; Stripe checkout + webhooks + entitlements + gating; onboarding checklist + nudges | H1–H3, L1–L3 |
| E8 Ops + launch | 03, 20 | Hetzner nodes, compose files, Traefik, Cloudflare, backups + restore test, Sentry/logs/metrics/alerts, status page, privacy/cookie pages, changelog/roadmap pages | staging sandbox suite green; restore test passes; production smoke |
**Day-one milestone (inside E3–E5):** a bot that crawls a site, answers with citations in the widget, and captures a lead — deploy to staging as soon as it works.
**Phase gate:** all v1.0 acceptance tests green · onboarding usability run < 15 min · 3 pilot customers live.

## Phase 2 — v1.1 Inbox (≈8–10 weeks)
| Epic | Doc | Tickets | Gate |
|---|---|---|---|
| E9 Real-time engine | 12 | Socket.IO service, Redis adapter, auth, rooms, conversation_events + change stream, seq/idempotency, replay, presence, long-poll fallback, load harness | X2–X4, X10, X11 |
| E10 Inbox UI | 12, 17 | three-pane layout, list/filters/views, thread, composer (macros, notes, attachments), context pane, shortcuts, bulk actions, snooze, search with identifiers, PWA shell | X1, X8 |
| E11 States, assignment, notifications | 12 | state machine, handoff integration, AI suppression/abort, manual/rule/round-robin, reminders/escalation, web push/email/Slack notifications, DND, watchdog | X5–X7, X9, X12 |
| E12 Contacts + CSAT + widget live-chat additions | 12, 08 | contacts, timeline, merge/undo, CSAT card, agent typing, read receipts, availability, offline capture, uploads | widget W-suite re-run |
| E13 Importers, Notion, usage, scheduling | 13 | Chatbase importer + report, generic import, Notion OAuth + sync, usage/cost dashboard, scheduled re-crawl | M1–M4 |
**Gate:** dropped-message test suite green for 7 days on staging soak; 5 pilot teams using the inbox daily.

## Phase 3 — v1.2 Channels + tools (≈6 weeks)
| Epic | Doc | Tickets | Gate |
|---|---|---|---|
| E14 WhatsApp + Slack relay | 14 | adapter contract, WhatsApp Cloud API, templates, media; Slack app + thread relay | C1, C2 |
| E15 Tools + rich messages + typing preview | 14 | HTTP tools, confirmation cards, presets, cap/logging; card/quick_replies/form types; typing preview | C3, C5 |
| E16 MCP + WordPress | 14 | MCP server + OAuth + tools; WordPress plugin + directory submission | C4 |
| E17 Analytics | 14 | statsDaily rollups, inbox metrics, dashboards, exports | C6 |

## Phase 4 — v1.3 Agency (≈4 weeks)
| Epic | Doc | Tickets | Gate |
|---|---|---|---|
| E18 Workspaces + client accounts | 15 | model, roles, switcher, isolation fuzz | A1 |
| E19 White-label + custom domains | 15 | branding, dashboard domain, widget domain via Cloudflare for SaaS, badge removal | A2 |
| E20 Per-client keys + reporting | 15 | key scoping, fallback toggle, client reports | A3 |

## Phase 5 — v2 backlog (not scheduled)
Email channel · Messenger/Instagram/Telegram · Shopify + order lookup · ticketing presets · AI-drafted replies · auto-tagging/topic clustering · EU residency · PII redaction · evaluation suite · BYOK rerank · managed credits · OCR for scanned PDFs.

## Dependency graph
E1 → E2 → E3 → E4 → E5 → E6 → E7 → E8; E9 → E10/E11 → E12/E13; E14–E17 after Phase 2; E18–E20 after Phase 3.

## Estimates (2 devs, weeks)
E1 1.5 · E2 1 · E3 2 · E4 1.5 · E5 2 · E6 2 · E7 1.5 · E8 1 → ~6–7 with overlap. Phase 2: E9 2.5 · E10 2.5 · E11 2 · E12 1.5 · E13 2. Phase 3: 6. Phase 4: 4.
