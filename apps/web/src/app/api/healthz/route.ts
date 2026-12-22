/**
 * Liveness. docs/03-architecture-deploy.md § CI/CD: the blue/green production deploy
 * watches /healthz for 60 seconds and rolls back automatically if it fails, so this must
 * answer without touching any dependency — a database blip is not a reason to roll back a
 * healthy container.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return Response.json({ ok: true, service: 'web', uptimeSeconds: Math.round(process.uptime()) });
}
