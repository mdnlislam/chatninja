# 20 — Ops Runbook

## Deploy
`gh workflow run deploy-prod.yml -f tag=vX.Y.Z` → per-node compose pull/up; blue/green web; health gate; Slack summary. Data node deploys only with a migration note.

## Rollback
Re-run deploy with previous tag; migrations are reversible (`pnpm db:migrate:down --to <name>`).

## Backups / restore
Nightly job; `infra/scripts/restore-test.sh` weekly into staging; manual restore steps documented in script header.

## Incidents
- Sev-1: dropped messages, cross-tenant exposure, key leak, site down > 5 min. Page on-call; status page update within 10 min; postmortem within 48 h.
- Sev-2: provider outage affecting many bots (widget shows degraded state); crawl backlog > 1 h.
- Sev-3: single-account issues.

## Files in chat
1. Create a Cloudinary account and set `STORAGE_PROVIDER=cloudinary`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` for **both** web and worker. Run `pnpm db:migrate`.
2. Send a photo from a phone and open it in the inbox.
3. For documents, run ClamAV where the web app can reach it and set `CLAMAV_HOST`. If a PDF then uploads but does not open, check Cloudinary's Security settings: free accounts can block PDF delivery.
4. Keep the worker running: it deletes files nobody sent (after 24 h) and those of deleted bots.

## Monitoring checklist
Dashboards: latency, queues, crawl, LLM errors by provider, sockets, disk. Alerts to Slack `#ops` and email.

## Routine
Daily: alerts review. Weekly: restore test, dependency audit, cost review. Monthly: rotate MASTER_KEY? (quarterly), review fair-use outliers, update model price table.

## Support macros (for the founder's team)
Key invalid · site not crawling (robots/JS) · widget not showing (origin allow-list) · handoff not received (Slack webhook test) · refund request.
