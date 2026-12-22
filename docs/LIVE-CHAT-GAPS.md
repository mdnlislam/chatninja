# Live chat gaps (widget ⇄ dashboard)

Audited 2026-11-20 on branch `epic/E5` (contains E1–E6). This is the settled list of what is
missing for two-way live chat between the widget (served from the CDN) and the admin
dashboard. **Do not re-audit.** Tick items off as they land, and update `docs/STATUS.md`.

Specs: `docs/12-inbox-realtime.md` (E9–E11), `docs/10-handoff-v1.md` (E7), `docs/08-widget-sdk.md`.

## What already works

- Visitor ↔ AI chat: `POST /api/v1/chat`, streamed over SSE, with citations and fallback.
- Dashboard can read conversations: `GET` list and `GET` one, permission `conversation:read`.
- `Message` has `seq` (unique per conversation) and `clientMsgId` (unique per account).
- Mongo replica set, Redis and Qdrant are available through `pnpm dev:up`.

## Missing, in build order

- [ ] **1. Realtime service (`apps/realtime`).** Currently a placeholder: `/healthz` only,
      `implemented: false`. `socket.io` and `@socket.io/redis-adapter` are not in any
      `package.json`.
  - `/visitor` namespace (signed visitor token) and `/agent` namespace (session/JWT).
  - Tenant-scoped rooms: `tenant:{accountId}`, `conv:{id}`, `visitor:{sid}`, `agent:{userId}`.
  - Reconnect replay: client sends `{convId: lastSeq}`, server replays events with `seq > lastSeq`.
- [x] **2. Agent reply path** (2026-12-22, `state=handoff` instead of `aiSuppressed`).
      `POST /api/v1/bots/:id/conversations/:cid/messages`.
  - Atomic `$inc` on `conversations.seqCounter`.
  - Sets `aiSuppressed`; aborts any in-flight AI stream for that conversation.
  - `clientMsgId` idempotency.
- [ ] **3. `conversation_events` collection + change-stream publisher.** The API never emits
      to sockets directly. It persists, and the realtime service publishes from the change
      stream via Redis. Neither the collection nor the listener exists. Needs a migration
      and an entry in `MODELS_WITH_MIGRATIONS`.
- [x] **4. Widget live mode** (2026-12-22, by polling `POST /api/v1/chat/events`; no socket yet).
  - Open a socket after handoff; receive agent messages; send messages that skip the AI.
  - Long-poll fallback: `GET /api/v1/conversations/:id/events?since=seq`.
  - Re-run the W-suite and keep the bundle budgets (W4).
- [x] **5. Minimal dashboard inbox** (2026-12-22, by polling).
      Needs a thread with a composer and live updates. This is the stripped-down core of
      E10, without the three-pane layout, macros and shortcuts.
- [ ] **6. Conversation states.** The model only has `open | handoff | closed`. The full
      machine (`handoff_requested`, `assigned`, `human_handling`, `resolved`, ...) is E11.
      For a first version, reuse `handoff` and `closed`.
- [ ] **7. Deploy wiring (E8).** `CDN_URL` defaults to `localhost:3000` (widget served by
      Next at `/widget/v1/*`).
  - Production needs `cdn.chatninja.ai`.
  - A WebSocket-capable route to the realtime service through Traefik and Cloudflare.
  - CORS and origin allow-list entries for the socket.

## Not blocking

Handoff notifications (Slack/email) belong to E7, which is partial. Payment (E7) is
unrelated to chat.

## Acceptance tests to write first (docs/12)

- **X2** concurrent visitor and agent sends: both persisted, ordered by `seq`, no duplicates.
- **X3** 20 s network drop: reconnect replays the delta exactly once.
- **X4** optimistic send under throttling reconciles; a server reject rolls back.
- **X10** a socket for account A cannot join `conv:` rooms of account B (fuzz).

## Constraints from HANDOVER.md that apply here

- Visitor-facing routes go through `lib/bots/publicBot.ts` only.
- Never leave a lazy Mongoose query or async generator escaping `runWithTenant`; use `bindToTenant`.
- Every failure in a chat turn must become an SSE `error` event, never an HTTP status.
- A new `runWithTenant` caller requires updating the S1 snapshot in `s1-secret-leak.spec.ts`.
- A new model needs its migration, `MODELS_WITH_MIGRATIONS`, and `models.meta.test.ts` updated.
