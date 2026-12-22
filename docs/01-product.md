# 01 — Product

## Vision
An AI support agent trained on your data that hands off to your team when needed — bought once, running on your own AI key, with a live inbox as good as Crisp's.

## Positioning
- Headline: **AI support that hands off to your team. Pay once. Unlimited seats. Your own key.**
- Switch from Chatbase: no message credits, no $99/month branding fee, no bot that switches off when a balance hits zero.
- Switch from Crisp: no seat caps, no expiring AI credits, AI that is the product rather than a bolt-on.

## Personas
| Persona | Job | Tier |
|---|---|---|
| Founder / SMB | Answer visitors and capture leads with a predictable cost | Starter / Pro |
| Support team | AI deflects; humans finish in one inbox | Pro |
| E-commerce | Product/order questions; WhatsApp | Pro |
| Agency | Bots and inboxes for many clients under their brand | Agency |
| Developer | API, MCP, HTTP tools, OpenAI-compatible endpoints | Any |

## Tiers (one-time)
| | Starter $59 | Pro $129 | Agency $249 |
|---|---|---|---|
| Bots | 2 | 10 | 50 |
| Characters / crawl pages per bot | 5M / 500 | 20M / 3,000 | 50M / 15,000 |
| Concurrent visitors (fair use) | 500 | 2,000 | 10,000 |
| Badge removal | — | ✓ | ✓ |
| Inbox basics (v1.1) | ✓ | ✓ | ✓ |
| Round-robin, routing, snooze, reminders | — | ✓ | ✓ |
| WhatsApp, Slack, WordPress, MCP, tools (v1.2) | — | ✓ | ✓ |
| Workspaces, white-label, custom domains (v1.3) | — | — | ✓ |
| Support | Email | Email + WhatsApp | Priority + WhatsApp |
Seats unlimited on every tier. 30-day refund. Upgrade pays the difference.

## Release plan
- **v1.0 Launch** — sellable, small: builder, crawl/files/Q&A, BYOK, hybrid retrieval + citations, widget/iframe/API, leads, notify-and-route handoff, logs, licensing, onboarding. First internal milestone ("day one"): a bot that crawls a site, answers with citations in the widget, and captures a lead.
- **v1.1 Inbox** — real-time engine, live inbox, contacts, push, Chatbase importer, Notion, usage/cost dashboard, scheduled re-crawl.
- **v1.2 Channels + tools** — WhatsApp, Slack relay, WordPress, MCP server, HTTP tools, rich messages, typing preview, analytics.
- **v1.3 Agency** — workspaces, client sub-accounts, per-client keys, white-label, custom domains.
- **v2 Depth** — email channel, Meta/Telegram, Shopify, ticketing presets, AI-drafted replies, residency, PII redaction, eval suite, managed credits.

## Non-goals
No custodial inference, no voice/video/co-browsing, no marketing campaigns, no knowledge-base product, no native apps, no self-hosted edition, no fine-tuning.

## Why it stays cheap
No inference cost. Crawl bounded by fair use with BYO crawler. Vectors in Qdrant and data in Mongo on our own Hetzner nodes. WebSocket cost bounded by concurrent-visitor fair use with long-polling fallback.
