# 12 — Live Inbox and Real-time Engine (v1.1)

## Goal
Crisp-quality live chat for the core job: states, assignment, collision detection, presence, notes, macros, search, shortcuts, snooze, reminders, CSAT — as a web PWA with push. Seats unlimited.

## States and transitions
| State | Enter | Exit |
|---|---|---|
| ai_handling | new conversation, `bot.aiEnabled` | handoff → handoff_requested; resolve |
| handoff_requested | trigger (10-handoff-v1 rules) | assign → assigned; auto-resolve after 7 days idle |
| assigned | manual/rule/round-robin | first agent reply → human_handling; unassign |
| human_handling | agent replies | resolve; snooze |
| snoozed | agent snoozes | wake time or visitor message → previous active state |
| resolved | agent/AI/bulk | visitor message → reopened |
| reopened | inbound on resolved | AI resumes if no agent online and aiEnabled, else handoff_requested |
Rules: after any human message, `aiSuppressed=true` until resolved. Agent message interrupts an in-flight AI stream (abort controller keyed by conversation).

## Inbox UI
Three panes: list (filters, saved views: Mine, Unassigned, Mentions, Snoozed, All), thread (messages, notes inline, composer with macros `!`, `/note`, attachments, emoji), context (contact, custom data, pages visited, bot, tags, assignment, snooze, resolve). Keyboard shortcuts: Cmd/Ctrl+F search, Cmd/Ctrl+P palette, Enter send, Cmd/Ctrl+Enter send&resolve, Shift+Enter newline, Cmd/Ctrl+Alt+R resolve, Cmd/Ctrl+Alt+U unresolve, Cmd/Ctrl+Alt+↓/↑ next/prev, ↑ edit last, A assign, E resolve, S snooze. Remappable in settings.
List ordering: handoff_requested first, then assigned/human with unread, then by lastMessageAt.

## Assignment
Manual (self/teammate). Rules (v1.1): by bot, page URL pattern, language, tag, identified attribute → assignee or team. Round-robin: among agents `online` and not DND with `openAssigned < capacity` (default 10); if none → stays queued + team notification.

## Collision and presence
`viewing:{convId}` Redis set (agents currently viewing, TTL 6 s heartbeat) → avatars in thread header; `typing:{convId}:agent:{id}` → "X is replying…"; visitor typing → indicator only (preview is v1.2).
Presence per agent: online/away/dnd/offline; auto-away after 5 min idle; DND manual.

## Notes, mentions, tags, macros
Private notes (`kind=note`); `@mention` → notification; AI summary at handoff pinned (`kind=ai_summary`); tags with color; macros with `{{contact.name}}`, `{{contact.email}}`, `{{agent.name}}`, custom attributes.

## Search
Global: conversations by contact name/email, message text (Mongo text index), and exact identifiers (`identifiers[]` extracted on message write). Filters combine.

## Snooze and reminders
Snooze presets (1 h, 4 h, tomorrow 9 am, next week, until reply). First-response reminder default 2 min after assignment; escalation re-notifies at 10 min; configurable per account.

## CSAT
On resolve, widget shows 1–5 stars + optional comment; stored on conversation; per-agent CSAT in analytics (v1.2).

## Contacts
Created on identify or lead; timeline of conversations, notes, events; attributes; manual merge with undo; export CSV.

## Real-time engine (`apps/realtime`)
- Socket.IO 4, Redis adapter, JWT auth (agent) or signed visitor token; namespaces `/agent`, `/visitor`.
- Rooms: `tenant:{accountId}` (list updates), `conv:{id}`, `agent:{userId}`, `visitor:{sid}`.
- Write path: API persists message with `seq` (atomic) → inserts `conversation_events` → change stream in realtime service publishes to rooms via Redis. No direct socket emits from API.
- Client: optimistic insert with `clientMsgId`; ack replaces with server `seq/_id`; reconnect sends `{convId: lastSeq}` map → server replays events with `seq > lastSeq`.
- Long-polling fallback endpoint `/api/v1/conversations/:id/events?since=seq` used when concurrent visitors exceed fair use or sockets fail.
- Presence heartbeat 20 s; TTL 45 s.

## Notifications
Web push (VAPID; PWA manifest + service worker; iOS requires installed PWA — onboarding modal explains), email (Resend), Slack. Per-agent prefs; assigned-only vs all; DND. Retry 3× with backoff; watchdog: assigned + no reply after reminder → re-notify + escalate to owner.

## PWA
Manifest, service worker (cache shell, push handler), install prompt, badge count on icon where supported.

## Acceptance
- X1: Two agents open a conversation → viewing avatars < 500 ms; one types → "replying" indicator.
- X2: Concurrent sends from visitor and agent → both persisted, ordered by `seq`, no duplicates.
- X3: Network drop 20 s → reconnect replays delta exactly once.
- X4: Optimistic send under throttled network → instant render, reconciles; server reject rolls back.
- X5: Round-robin skips offline/DND; none online → queued + team notified.
- X6: Handoff → summary note pinned; agent reply aborts AI stream mid-way.
- X7: Resolve then visitor reply → reopened; AI resumes only if no agent online.
- X8: Exact order-ID search returns the conversation first.
- X9: Reminder fires at 2 min; escalation at 10 min.
- X10: Tenant isolation: socket for account A cannot join `conv:` of account B (fuzz test).
- X11: 5,000 concurrent visitor sockets across 2 realtime pods → delivery p95 < 500 ms.
- X12: Push delivered to installed PWA; DND suppresses push, badge persists.
