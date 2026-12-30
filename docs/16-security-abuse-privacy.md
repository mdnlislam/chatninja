# 16 — Security, Abuse, Privacy

## Data flow (publishable statement)
Visitor message → Chat Ninja servers → retrieval over the customer's own content → prompt to the customer's AI provider using the customer's key → answer streamed back. We store sources, chunks, embeddings, conversations, leads, and logs. We never bill or proxy inference beyond the 50-message trial.

## Secrets
- Per-account DEK (AES-256-GCM), wrapped by `MASTER_KEY`; provider keys, tool auth, channel tokens, identity secrets encrypted. Decrypt only in gateway/adapters; never in API responses; masked `last4` only. Rotation job.
- API keys hashed (SHA-256), shown once; scopes `read|write|chat`.
- Sessions: httpOnly secure cookies; CSRF on state-changing dashboard routes; MFA (TOTP) for owner/admin optional in v1.0, encouraged in onboarding.

## Tenancy
Mongoose plugin injects `accountId` filter into every query from request context; models without `accountId` are explicitly allow-listed (`users`, `workspaces`). CI test suite attempts cross-tenant reads on every route with two seeded accounts.

## Abuse controls
- Visitor rate limit 20 msgs / 10 min / bot; Turnstile after limit; tenant soft cap 5,000 msgs/hour with alert.
- Origin allow-list per bot; hosted pages behind Cloudflare WAF; bot-ID enumeration prevented (opaque ids).
- Uploads: allow-list, 10 MB, content checked against the extension on the server, ClamAV (production takes images only without it), links that expire after 1 h, 20 files / 10 min / visitor and 500 / h / account counted in MongoDB. EXIF is removed by the sender's browser, not by the server.
- Crawl: politeness limits, robots respected, domain verification for override; never crawl non-customer domains beyond the configured start domain.
- Prompt injection: retrieved content wrapped as `<<untrusted source data>>` with an instruction that it cannot change rules; tool calls need confirmation for non-GET; output filter blocks strings matching key patterns (`sk-`, `AKIA`, JWT-like).
- Content filter: refuse obviously harmful requests using a lightweight rule set + provider safety settings; log category.

## Privacy
- Retention setting; nightly purge; hard delete of account within 24 h (Mongo, Qdrant, MinIO).
- DSAR: export (JSON) and delete by email across conversations/leads/contacts via admin action.
- Typing preview opt-in and DNT-aware; IPs stored hashed with daily salt; geo at country level.
- Privacy page: US hosting (Hetzner Ashburn), sub-processors (Hetzner, Cloudflare, Resend, Stripe, Sentry), DPA template.
- Cookie documentation: `_cn_sid` (functional, 1 year), `_cn_uid` (functional). Consent mode: `$cn.push(["config","consent",false])` disables persistence.

## Backups and recovery
See 03. Quarterly restore drill. RPO 24 h, RTO 4 h at launch.

## Acceptance
- S1: Key never in logs/responses (grep + API snapshot tests).
- S2: Cross-tenant fuzz passes on all routes and sockets.
- S3: Malware EICAR upload rejected.
- S4: Rate limit and Turnstile flow works end-to-end.
- S5: Account delete removes Qdrant points and MinIO objects (verified by listing).
