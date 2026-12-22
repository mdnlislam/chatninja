# 10 — Handoff v1.0 (notify-and-route)

## Triggers
- Visitor asks for a human (intent classifier: keywords + a mini-model check when keywords absent).
- Fallback returned twice in a conversation.
- Keyword rules (bot.handoff.triggers.keywords).
- Guardrail hit (blocked topic) with `escalate` option.

## Behavior
1. Conversation `state = handoff`; AI suppressed for the rest of the conversation.
2. Notify: Slack incoming webhook (message with transcript summary + link to conversation) and/or emails (Resend) with full transcript and citations.
3. Widget shows handoff card: "A person will reply within {replyPromise}. Leave your email:" → creates a lead with `source=handoff`.
4. Owner replies from Slack/email? Not in v1.0. Owner sees the conversation in the dashboard and contacts the visitor by email. (v1.1 replaces this with the inbox.)

## AI summary (v1.0-lite)
On handoff, generate a 3-line summary (customer key, mini model) included in the notification.

## Acceptance
- H1: "talk to a human" → state handoff, Slack + email delivered within 10 s with transcript.
- H2: Two consecutive fallbacks → handoff.
- H3: Handoff card shown once; subsequent visitor messages stored, no AI replies.

## Replying and the unanswered email (added 2026-12-22)
- The team replies from Bots → Conversations. A reply moves the conversation to `handoff`; closing it returns the next message to the AI when `bot.aiEnabled`.
- When a person has to answer (`handoff`, or `aiEnabled=false`), the first unanswered visitor message queues `notify.unanswered` with `handoff.unanswered.afterMinutes` of delay (default 5, 1–1440). A reply or a close cancels it.
- Recipients: `handoff.emails`, or the account owner when that list is empty; also Slack when enabled. The worker must be running.
- Replying to the email does not reach the visitor, and a visitor who has left is not emailed the reply.
