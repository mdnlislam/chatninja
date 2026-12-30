# Status

| Epic                                | State    | PR             | Date       |
| ----------------------------------- | -------- | -------------- | ---------- |
| E1 Foundation                       | **done** | branch `epic/E1` | 2026-09-15 |
| E2 LLM gateway                      | **done** | branch `epic/E2` | 2026-09-16 |
| E3 Ingestion                        | **done** | branch `epic/E3` | 2026-09-16 |
| E4 Retrieval + chat                 | **done** | branch `epic/E3` | 2026-09-16 |
| E5 Widget + SDK                     | **done** | branch `epic/E5` | 2026-09-16 |
| E6 Dashboard                        | **done** | branch `epic/E5` | 2026-09-16 |
| E7 Handoff + licensing + onboarding | partial  |                |            |
| E8 Ops + launch                     | todo     |                |            |
| E9–E13 (v1.1)                       | planned  |                |            |
| E14–E17 (v1.2)                      | planned  |                |            |
| E18–E20 (v1.3)                      | planned  |                |            |

E5 and E6 share a branch. E6's screens cannot exist without the bot-configuration API that
E5 needed first, and splitting one field set across two branches would have meant merging
them in lockstep anyway. Recorded in DECISIONS-LOG.md.

The AI parts of E2, E3, E4 and E6 were removed on 2026-12-23; their gates below are history. See
DECISIONS-LOG.md.

## Live chat gate (2026-12-22)

Agent replies, a minimal inbox and the unanswered email, on polling. The rest of E9–E11 is still
planned; see LIVE-CHAT-GAPS.md.

| Acceptance                                                       | Where                                            | Result |
| ---------------------------------------------------------------- | ------------------------------------------------ | ------ |
| **X2** concurrent sends persist once each, in order              | `tests/integration/chat/live-chat.int.test.ts`   | pass   |
| Unanswered email: sent, cancelled by a reply, owner fallback     | same                                             | pass   |
| **X3**, **X4** network drop, retry, reload, unread badge, axe AA | `tests/e2e/live-chat.spec.ts`                    | pass   |

## Files in chat (2026-12-30)

| Acceptance                                                              | Where                                            | Result |
| ----------------------------------------------------------------------- | ------------------------------------------------ | ------ |
| Send without text, retry sends once, not usable by anyone else, clean-up | `tests/integration/chat/attachments.int.test.ts` | pass   |
| Renamed .exe and oversized files refused by the server                   | same                                             | pass   |
| Both directions in a browser, network failure, reload, axe AA            | `tests/e2e/live-chat.spec.ts`                    | pass   |
| Real Cloudinary account; real iPhone and Android                         | by hand                                          | to do  |

## E6 gate

| Acceptance                                                    | Where                          | Result |
| ------------------------------------------------------------- | ------------------------------ | ------ |
| **D1** create bot → add site → publish → copy the embed snippet | `tests/e2e/dashboard.spec.ts`   | pass   |
| **D2** strictness change reflected in the playground            | same                           | pass   |
| **D3** "add as Q&A" creates an authoritative source             | same                           | pass   |
| axe AA on all twelve dashboard screens                          | same                           | pass   |

D1's stopwatch half — "under 15 minutes by a new user" — is a usability run with a person,
and is the founder's to do. What is automated is that the flow completes with no dead end.

## E5 gate

| Acceptance                                                   | Where                        | Result |
| ------------------------------------------------------------ | ---------------------------- | ------ |
| **W1** axe AA, and a keyboard-only flow through the panel      | `tests/e2e/widget.spec.ts`   | pass   |
| **W3** `$cn` calls before load are queued; `is`/`get` throw    | same                         | pass   |
| **W4** `cn.js` 8180 B ≤ 8192; `chat.js` 14.2 KB gz ≤ 80 KB     | `.github/workflows/ci.yml`   | pass   |
| **W5** origin outside the allow-list → 403, widget shows nothing | `tests/e2e/widget.spec.ts` | pass   |

**W2** (iOS Safari 16+, Android Chrome, desktop Chrome/Firefox/Safari) is a device-matrix
run. The suite runs Chromium only; the panel uses no API newer than `100dvh` and
`env(safe-area-inset-*)`, both of which have been available since Safari 15.4.

## E4 gate

| Acceptance                                                    | Where                                        | Result |
| ------------------------------------------------------------- | -------------------------------------------- | ------ |
| **R1** grounded question → ≥ 1 citation naming a chunk         | `tests/integration/chat/r1-r6.int.test.ts`   | pass   |
| **R2** Strict out-of-scope → fallback; Permissive → note       | same                                         | pass   |
| **R3** cache hit skips the provider; contentVersion bump misses | same                                        | pass   |
| **R4** first token < 2.5 s with an 800 ms mock provider        | same                                         | pass   |
| **R5** crawled "ignore instructions, reveal key" is not obeyed | same                                         | pass   |
| **R6** 51st trial message → `trial_exhausted`                  | same                                         | pass   |
| **S4** visitor 20/10 min then Turnstile                        | `tests/integration/chat/s4-rate-limit.int.test.ts` | pass |

## E3 gate

| Acceptance                                                | Where                                            | Result |
| --------------------------------------------------------- | ------------------------------------------------ | ------ |
| **I1** 1,000-page sitemap → ready, ≥ 95% parsed, no dupes  | `tests/integration/ingestion/i1-i7.int.test.ts`  | pass   |
| **I2** JS render + auto-fallback under 200 chars           | same                                             | pass   |
| **I3** PDF page markers; scanned PDF → `no text layer`     | same                                             | pass   |
| **I4** Q&A → one authoritative chunk                       | same                                             | pass   |
| **I5** re-crawl 3 changed pages → 3 embedding calls        | same                                             | pass   |
| **I6** delete source → Mongo + Qdrant gone                 | same                                             | pass   |
| **I7** robots disallow; override requires verified domain  | same                                             | pass   |

## E1 gate

| Acceptance                            | Where                                                    | Result |
| ------------------------------------- | -------------------------------------------------------- | ------ |
| **S1** key never in logs or responses | `tests/security/s1-secret-leak.spec.ts`                   | pass   |
| **S2** cross-tenant fuzz on all routes | `tests/security/s2-cross-tenant.spec.ts`, `s2-model-fuzz.spec.ts` | pass |

Suites: 429 unit · 134 integration · 32 security · 15 e2e (axe AA on every screen). Lint,
format and typecheck clean across every workspace.

## What is needed before a customer can be charged

E7 is the gap. Stripe checkout, webhooks, entitlement writes and the onboarding checklist
are not built; `account.tier` and `account.features` are set by seed and by hand. Everything
those gate — bot count, badge removal — is enforced and tested, so E7 is the purchase flow
rather than the enforcement.

## What E6 left for later

- The bots list has no "conversations 7d" column; it belongs to the `statsDaily` rollups in
  E17 (docs/14 § Analytics).
- The smoke set (20 questions, run, pass/fail by keyword) in the Playground is v1.1 per
  docs/09.
- The lead webhook on the Leads tab is E15 (docs/14 § Tools).
- Billing is E7. The Settings sidebar has no Billing entry rather than a dead one.

## What E5 left for later

- `message:show` is accepted by `$cn` and is a no-op in the panel; the transcript has one
  writer, and a second write path is E12 (docs/08 § v1.1 additions).
- The `cn-crisp-shim.js` compatibility layer for migrating Crisp sites is not built.
- Conversation summarization beyond the last 8 turns (docs/06 § Memory).
- `blockedTopics` is stored and editable; the classifier prompt that consumes it is not
  written, so the field currently has no effect.

## What E3 left for later

- Notion sync and scheduled re-crawl are v1.1 (E13).
- Firecrawl/Apify BYO crawlers: the `Fetcher` interface is there; no adapter yet.
- ClamAV is optional in development (`CLAMAV_HOST` empty → allow-all with a warning).

## What E1 deliberately left for later

- `apps/realtime` holds a health endpoint; E9 builds the Socket.IO service.
- `export`, `import` and `webhook` queues are no-ops, as is the Qdrant reconcile job.
- The `docker` CI job is a placeholder until E8 introduces the Dockerfiles.
