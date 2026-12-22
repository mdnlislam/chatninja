# 14 — Channels, Tools, MCP, Rich Messages, Typing Preview, Analytics (v1.2)

## Channel adapter contract
`inbound(raw) → NormalizedMessage{externalConvKey, contact{externalId, phone?, name?}, text|attachments}`; `outbound(conversation, message) → provider call`; `verify(req)`; `status()`. Each channel maps to a conversation keyed by `(botId, channel, externalConvKey)`; contacts merged per 02-decisions rules.

## WhatsApp (Cloud API)
Connect via Meta Embedded Signup (or manual phone number id + token); webhook verification; inbound text/media; outbound text/media; 24-hour window: outside window, use approved template (customer configures one "follow-up" template); delivery/read receipts mapped to message status. Media stored in MinIO after scan.

## Slack relay
Slack app: conversation notifications post to a channel with thread; agent replies in the thread are relayed to the visitor (Events API `message` in thread); reactions ✅ resolve. Optional: inbox is the primary UI; Slack is convenience.

## WordPress plugin
Settings page (bot id, allow-list), auto-injects the embed; published on WordPress.org (review). Version pinned to widget `v1`.

## MCP server (`mcp.chatninja.ai`)
Streamable HTTP; OAuth 2.1 PKCE per account. Tools: `query_knowledge(botId, question) → {answer, citations}`, `list_bots()`, `get_conversation(convId)`, `search_conversations(query)`, `create_qna(botId, question, answer)` (write, confirm). Every call audit-logged with `actor.type=mcp`.

## HTTP tools (function calling)
Tool definition: name, description, JSON schema params, endpoint, method, auth (header/bearer encrypted), `confirmRequired` (default true for non-GET), allowed domains, timeout 10 s, response truncated to 2 KB and labeled untrusted. Model decides; confirmation card in widget ("I'll create a ticket titled X — OK?"); per-conversation cap 5 calls; tool call and result logged on the message.
Presets: Cal.com/Calendly booking card (link card, no API), custom webhook.

## Rich messages
Message types `card` (title, text, image, buttons), `quick_replies`, `form` (fields). Renderable in widget and WhatsApp (mapped to interactive messages where supported).

## Typing preview (visitor → agent)
Opt-in per bot; disabled under DNT; debounced 300 ms; never persisted; shown in thread as ghost text.

## Analytics
Inbox metrics: first response (p50/p90; human-only and incl. AI), resolution time, AI deflection rate (resolved with no human), CSAT, reopen rate, per-agent (resolved, open, median handle, concurrent), busiest hours heatmap, volume by channel. Rollups nightly into `statsDaily`; live today computed.

## Acceptance
- C1: WhatsApp inbound → conversation in inbox; agent reply delivered; outside window → template used.
- C2: Slack thread reply → visitor receives it in the widget.
- C3: HTTP tool with confirmation → declines do not call; schema-invalid args rejected; cap enforced.
- C4: MCP `query_knowledge` returns citations; write tool requires confirmation and is audit-logged.
- C5: Typing preview hidden under DNT.
- C6: Analytics rollup equals raw computations on a seeded dataset.
