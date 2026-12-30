# 08 — Widget and `$cn` SDK (v1.0; live-chat additions v1.1)

## Embed
```html
<script>window.CN_BOT_ID="bot_...";</script>
<script async src="https://cdn.chatninja.ai/widget/v1/cn.js"></script>
```
Loader `cn.js` < 8 KB: creates `$cn` queue, injects launcher, lazy-loads `chat.js` (< 80 KB gz) on first open or after 5 s idle prefetch. Bundle URLs versioned (`/widget/v1/…`), immutable caching; `v1` alias updated on release; breaking changes go to `v2`.

## Rendering
Shadow DOM host `<cn-widget>`; no global CSS leakage; CSS custom properties for theming; z-index configurable. Launcher (56px circle or pill with label), panel 380×640 desktop, full-screen sheet on mobile (< 640px). Positions bottom-right/left with offsets.

## Features (v1.0)
Welcome message, suggested questions chips, streaming text with markdown (links, lists, code, bold), citations block (collapsible "Sources" with title + link), thumbs feedback, lead form (inline card), handoff card (contact form), file/image display, sound toggle, persistent session via `_cn_sid` cookie + localStorage, unread badge, "Powered by Chat Ninja" (Starter), keyboard accessible (WCAG 2.1 AA), `prefers-reduced-motion` respected, RTL support.

## v1.1 additions
Agent typing indicator, read receipts, availability + expected reply time, offline email capture, CSAT card on resolve, agent avatar/name, notification sound on agent reply.

## Files (2026-12-30)
📎, paste, or a phone's camera; up to 5 files per message, with or without text. Images are redrawn in the browser at 2560 px at most, which also removes their location data. Bytes go from the browser straight to storage: `POST /api/v1/chat/uploads` gives permission, `POST /api/v1/chat/uploads/complete` has the server check the stored bytes, and `attachmentIds` on `POST /api/v1/chat` sends them. The button is hidden when no storage is configured.

A customer site with a Content-Security-Policy must also allow `https://api.cloudinary.com` in `connect-src` and `img-src`, and `blob:` in `img-src`.

## `$cn` SDK (queue-based, Crisp-shaped)
```js
$cn.push(["set", "user:email", ["a@b.com", "<hmac-hex>"]]);
$cn.push(["set", "user:nickname", "Ada"]);
$cn.push(["set", "session:data", { plan: "pro" }]);
$cn.push(["do", "chat:open"]); // chat:close | chat:toggle | chat:show | chat:hide
$cn.push(["do", "message:send", ["text", "Hello"]]);
$cn.push(["do", "message:show", ["text", "Hi from the site"]]);
$cn.push(["on", "message:received", (m) => {}]); // chat:opened, chat:closed, session:loaded, lead:submitted, handoff:requested
$cn.push(["config", "color:theme", "indigo"]); // color:mode, position:reverse, sound:mute, hide:on:mobile, launcher:label
$cn.is("chat:opened"); $cn.get("session:identifier"); // after CN_READY
```
Compatibility shim `cn-crisp-shim.js`: rewrites `$crisp.push([...])` calls to `$cn` for migrating sites; documented mapping table; unsupported calls no-op with console warning.

## Identity
HMAC-SHA256 of email with the **account's** identity secret (Settings → Identity); computed server-side by the customer; verified users get a badge; mismatch → treated as unverified and logged.

> **Amended by E5.** This section said "the bot's identity secret" while docs/09 put the
> screen at account level. The secret is account-level: a customer signs one address for
> every bot they run.

## Hosted page and iframe
`bots.chatninja.ai/<account>/<bot>` full-page chat with the same engine — literally the
same: the page loads the same `cn.js` a customer pastes on their own site, so the two
cannot drift. Until E8 brings up the CDN it is served at `/b/<account>/<bot>` on the app
host, and the bundles at `/widget/v1/:file`. Only a **published** bot is served; `<iframe src=… allow="clipboard-write">` embed snippet; custom domain for hosted page in v1.3.

## Performance and safety
First paint of launcher < 100 ms after script; no third-party fonts; CSP: only `cdn.chatninja.ai` and `api.chatninja.ai`; Turnstile challenge rendered inside the widget when rate-limited; origin allow-list per bot (wildcards allowed).

## Acceptance
- W1: axe-core AA passes; keyboard-only flow completes a chat and a lead.
- W2: Works on iOS Safari 16+, Android Chrome, desktop Chrome/Firefox/Safari; mobile sheet respects safe areas.
- W3: `$cn` calls before load are queued and executed after load; `is/get` before ready throw a clear error.
- W4: Bundle sizes within limits (CI check).
- W5: Origin not in allow-list → 403 and widget shows nothing (no error text to visitors).
