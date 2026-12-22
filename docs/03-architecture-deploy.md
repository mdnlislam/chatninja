# 03 — Architecture and Deployment

## Runtime map
```
Visitor browser ──widget (cdn.chatninja.ai)──▶ api.chatninja.ai (Next.js route handlers)
                                                    │ chat: retrieve (Qdrant) → LLM (customer key) → SSE
Customer dashboard ─▶ app.chatninja.ai (Next.js)     │ enqueue jobs (Redis/BullMQ)
                                                    ▼
                                     worker containers: crawl (Playwright) → parse → chunk → embed → Qdrant upsert
                                                       notify (Resend/Slack), reconcile, purge, exports, ClamAV
v1.1: realtime (Socket.IO) ── Redis adapter ── Mongo change stream on conversation_events
Data node: MongoDB 7 (rs0) · Redis 7 · Qdrant · MinIO
Edge: Cloudflare DNS/proxy/WAF/Turnstile · Cloudflare for SaaS (v1.3 custom domains)
```

## Services
| Service | Image | Node | Notes |
|---|---|---|---|
| web | apps/web (Next.js standalone) | app | Dashboard, API, hosted bot pages, webhooks |
| realtime (v1.1) | apps/realtime | app | Socket.IO, sticky not required (Redis adapter) |
| worker | apps/worker | worker | BullMQ consumers; Playwright installed; ClamAV sidecar (`clamav/clamav`) |
| mongo | mongo:7 | data | `--replSet rs0`; single member at launch; add members later |
| redis | redis:7 | data | persistence AOF |
| qdrant | qdrant/qdrant | data | volume-backed; snapshots nightly |
| minio | minio/minio | data | bucket `chatninja-files`, `chatninja-exports` |
| traefik | traefik:v3 | app | TLS via Cloudflare origin cert; routes web/realtime |

## Hetzner
- Project `chatninja-prod`, location `ash`. Private network `10.0.0.0/16`. Firewall: public 80/443 only on app node (Cloudflare IPs allow-list), SSH via Tailscale or allow-listed IP.
- Nodes: `app-1` CPX31 (4 vCPU/8 GB), `worker-1` CPX41 (8 vCPU/16 GB), `data-1` CCX23 (4 dedicated vCPU/16 GB, 160 GB) + attached volume 200 GB for Mongo/Qdrant/MinIO.
- Staging: one CPX31 running everything via `docker-compose.staging.yml`.

## Compose files (`infra/`)
- `docker-compose.app.yml`, `docker-compose.worker.yml`, `docker-compose.data.yml`, `docker-compose.staging.yml`, `docker-compose.dev.yml` (all-in-one for local).
- Traefik labels on `web` and `realtime`. Health checks on every service. Restart `unless-stopped`.

## CI/CD (GitHub Actions)
1. `ci.yml`: lint, typecheck, unit tests, build images, push to GHCR on every PR.
2. `deploy-staging.yml`: on merge to `main` → SSH to staging, `docker compose pull && up -d`, run `pnpm db:migrate`, smoke tests (Playwright against staging).
3. `deploy-prod.yml`: manual dispatch with tag → per-node `pull && up -d` (data node last, and only when a migration requires it), blue/green on `web` via Traefik weight switch; automatic rollback if `/healthz` fails within 60 s.

## Migrations
`packages/db/migrations/*.ts` with `migrate-mongo`. Every migration idempotent and reversible. Index creation in migrations, not at model load in prod.

## Backups
Nightly 03:00 UTC on data node: `mongodump --gzip` → Qdrant snapshot API → `mc mirror` MinIO → upload all to Hetzner Object Storage bucket `chatninja-backups` with 30-day lifecycle. Weekly restore test into staging (`infra/scripts/restore-test.sh`), result posted to Slack.

## Observability
- Sentry (web, worker, realtime, widget with sampled sessions).
- Logs: pino JSON → Loki (Grafana on `worker-1`) or Axiom. Fields: `accountId`, `botId`, `requestId`, `jobId`.
- Metrics (Prometheus via `prom-client`): first-token latency, retrieval latency, queue depth per queue, crawl success rate, LLM error rate per provider, socket connections, delivery latency (v1.1).
- Alerts (Grafana → Slack/email): first-token p95 > 5 s for 10 min; queue depth > 5k; crawl failure > 20%; LLM error rate > 5% per provider; disk > 80%; backup missing.
- Status page (Instatus/Upptime) at status.chatninja.ai.

## Environments and secrets
`.env.example` documents everything. Secrets in `infra/secrets/*.env` encrypted with SOPS + age; decrypted on deploy. Master key for account data-key wrapping: `MASTER_KEY` (32 bytes base64), rotated with a re-wrap job.

## Cost
Launch ~€70–110/month for three nodes + volume + object storage; Cloudflare free/pro; Resend and Sentry free tiers.
