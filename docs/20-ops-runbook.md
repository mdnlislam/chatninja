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

## Monitoring checklist
Dashboards: latency, queues, crawl, LLM errors by provider, sockets, disk. Alerts to Slack `#ops` and email.

## Routine
Daily: alerts review. Weekly: restore test, dependency audit, cost review. Monthly: rotate MASTER_KEY? (quarterly), review fair-use outliers, update model price table.

## Support macros (for the founder's team)
Key invalid · site not crawling (robots/JS) · widget not showing (origin allow-list) · handoff not received (Slack webhook test) · refund request.
