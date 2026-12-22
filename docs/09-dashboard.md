# 09 — Dashboard (v1.0)

## Information architecture
Sidebar: Bots · Conversations · Leads · (v1.1 Inbox, Contacts) · Settings (Account, Team, Keys, Billing, Identity, Domains v1.3). Top: account switcher (v1.3), search (v1.1), help.

## Bots
- List with status, model, sources count, conversations 7d.
- Create: template picker → name → provider/model (key required or trial) → done; opens the bot workspace.
- Bot workspace tabs: **Sources**, **Behavior**, **Playground**, **Embed**, **Conversations**, **Leads**, **Handoff**, **Settings**.
  - Sources: add website/url/file/text/Q&A; progress with per-page status; retrain; delete; fair-use meter.
  - Behavior: template, system prompt editor with variables, persona, strictness selector (three cards with plain-language explanations), fallback text, guardrails toggles, welcome, suggested questions, language.
  - Playground: chat with citations panel, "why this answer" (retrieved chunks with scores), strictness toggle for comparison, smoke set (20 questions, run, pass/fail by keyword) — v1.1.
  - Embed: script snippet, origin allow-list, theme editor with live preview (colors, position, launcher, badge), hosted page link, iframe snippet, WordPress instructions (v1.2 plugin).
  - Conversations: table (time, channel, first message, messages, feedback, state), detail drawer with transcript, citations, tool calls (v1.2), "add as Q&A" from any visitor question, export CSV.
  - Leads: table, export CSV, webhook URL.
  - Handoff: (named Replies while the AI is off, when Sources, Behavior and Playground are hidden) unanswered-message email and its delay, triggers, Slack webhook, emails, contact form settings, reply promise text.
  - Settings: cache, rate limit, retention, delete bot.

## Settings
> **E6 status.** Account, Team, Keys and Identity are built. Billing is E7, and the sidebar
> has no Billing entry rather than a dead one. Account-level timezone and the hard-delete
> flow are not built; retention is.

- Account: name, slug, timezone, retention default, delete account (hard delete, 24 h).
- Team: invite by email, roles, remove; unlimited.
- Keys: add provider key (guided per provider, verify button, models fetched), label, default per bot; crawler keys.
- Billing: tier, purchase/upgrade (Stripe Checkout), invoices, refund policy link.
- Identity: HMAC secret, rotate.

## Empty states and onboarding
Every list has an empty state with the next action. Onboarding checklist (11-licensing-onboarding.md) pinned until complete.

## Acceptance
- D1: Create bot → add site → publish → embed snippet copied in under 15 minutes by a new user (usability run).
- D2: Strictness change reflected in playground immediately.
- D3: "Add as Q&A" creates an authoritative chunk and the playground answers it next run.
