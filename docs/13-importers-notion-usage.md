# 13 — Importers, Notion, Usage Dashboard, Scheduled Re-crawl (v1.1)

## Chatbase importer
- Input: Chatbase API key (Standard+). Calls: list agents → get agent config (name, instructions/system prompt, model, temperature, initial messages, suggested messages) → Sources API (text, qna, links, file metadata) → get-leads (v1) → conversations export (v2).
- Mapping: instructions → `systemPrompt` (template=custom); initial message → `welcome`; suggested → `suggested[]`; model → nearest supported model on the customer's provider; links → website/url sources queued for crawl; text → text sources; qna → Q&A sources; files → "needs re-upload" list; leads → `leads`; conversations → `conversations/messages` with `channel=import` (read-only).
- Free/Hobby Chatbase (no API): user pastes source URLs and uploads dashboard exports (leads CSV, conversations JSON); same mappers.
- Validation report: per item `imported | regenerated | needs_upload | failed` with counts; nothing silently dropped. Re-run is idempotent by `importBatch`.
- Field names for the Chatbase API are verified at build time against the live OpenAPI; adapt mapper and note in DECISIONS-LOG.

## Generic import
URL list (one per line or CSV), files, Q&A CSV (`question,answer`). Same report format.

## Notion
OAuth (public integration), page picker, recursive block fetch → markdown, schedule re-sync, respects `schedule`.

## Usage and cost dashboard
Per bot and account: messages, tokens in/out by model, `estCostCents` sum, cache hit rate and estimated savings, top questions, unanswered rate. Date range picker; CSV export. Provider price table maintained in `models.ts` with a "prices as of" date shown.

## Scheduled re-crawl
Per source `schedule` (weekly/daily on Pro+; manual on Starter) → repeatable job; change detection; summary email of changed pages (optional).

## Acceptance
- M1: Chatbase Standard key → bot created with prompt/welcome/suggested; link sources crawling; report counts match.
- M2: File sources listed as needs_upload with filenames.
- M3: Usage dashboard totals equal `usageEvents` sums for a seeded week.
- M4: Weekly schedule creates a repeatable job; a changed page re-embeds; unchanged do not.
