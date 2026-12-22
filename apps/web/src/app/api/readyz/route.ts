/**
 * Readiness: can this instance actually serve a request?
 *
 * Unlike /healthz this does check dependencies, and returns 503 when one is missing, so a
 * load balancer stops sending traffic to an instance that cannot answer.
 */
import { hasRedis, redis } from '@chatninja/core';
import { connectionState, connect } from '@chatninja/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const checks: Record<string, boolean> = { mongo: false };

  try {
    await connect();
    checks['mongo'] = connectionState() === 'connected';
  } catch {
    checks['mongo'] = false;
  }

  if (hasRedis()) {
    try {
      checks['redis'] = (await redis().ping()) === 'PONG';
    } catch {
      checks['redis'] = false;
    }
  }

  const ok = Object.values(checks).every(Boolean);
  return Response.json({ ok, checks }, { status: ok ? 200 : 503 });
}
