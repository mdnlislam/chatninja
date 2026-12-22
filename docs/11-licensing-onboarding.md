# 11 — Licensing, Entitlements, Onboarding (v1.0)

## Purchase
Stripe Checkout (one-time price per tier). Webhook `checkout.session.completed` → create `licenses` row → set `account.tier`, `features`, `limits`. Upgrade: Checkout with the difference (price lookup by `from→to`). Refund via Stripe → webhook `charge.refunded` → tier `none`, features off, 30-day grace then purge job.

## Feature flags (materialized on account)
`badge_removal, inbox_routing, channels, tools, rich_messages, typing_preview, analytics_full, notion, importer, scheduled_recrawl, workspaces, white_label, custom_domains`. Limits: `bots, charsPerBot, pagesPerBot, concurrentVisitors`.

## Enforcement
`requireFeature('channels')` middleware on API routes; UI hides or upsells. Limits soft (banner, slow queue). Never block a published bot.

## Trial
Account starts on `tier=none` with trial key; can build and test; publishing widget requires a key and purchase. Trial expires after 14 days or 50 messages.

## Onboarding checklist (persisted per account)
1. Create your first bot (template). 2. Connect an AI key (or use trial). 3. Add a website or file. 4. Ask it three questions in the playground. 5. Copy the embed and verify installation (we detect first widget load). 6. Set up handoff notifications.
Progress bar in dashboard; completion event fires `onboarding.completed`; email nudges at 24 h and 72 h for incomplete steps.

## Acceptance
- L1: Purchase Pro → features on within 60 s; badge hidden in widget.
- L2: Starter creating a third bot → blocked with upgrade modal.
- L3: Refund → features off after webhook; data retained 30 days.
