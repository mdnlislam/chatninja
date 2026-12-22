# 15 — Agency: Workspaces, Client Accounts, White-label, Custom Domains (v1.3)

## Model
Workspace (agency) → client accounts (each a full `accounts` doc with `workspaceId`). Workspace members: `workspace_owner|workspace_admin|workspace_agent`; can be granted per-client roles; client users (`client_viewer`) see only their account.

## Per-client keys
`providerKeys.clientAccountId`; bots in a client account use client keys by default; agency may set a workspace-level key as fallback (explicit toggle).

## White-label
Dashboard: logo, colors, product name, support links, email sender name; login page on custom dashboard domain. Widget: no badge, custom launcher assets, custom widget domain (`chat.client.com` CNAME → Cloudflare for SaaS custom hostname; widget loader served from that host).

## Custom domains
Cloudflare for SaaS: create custom hostname via API, show CNAME + TXT verification, poll status, TLS auto. Fallback to `*.chatninja.ai`.

## Reporting
Workspace overview: per-client bots, conversations, deflection, CSAT; client report page (read-only link) for each client.

## Billing
Agency tier unlocks workspace + up to 50 bots across clients; clients count as sub-accounts (no extra license). Fair-use per bot still applies.

## Acceptance
- A1: Client viewer cannot access sibling client data (fuzz across all API routes).
- A2: Custom widget domain serves `cn.js` over TLS; badge hidden.
- A3: Agency fallback key used only when client key absent and toggle on.
