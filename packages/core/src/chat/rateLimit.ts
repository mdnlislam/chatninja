/**
 * Visitor 20 / 10 min / bot and tenant 5,000 / hour. docs/06, docs/16 S4.
 *
 * After the visitor window is full, the next message must carry a Turnstile token.
 * The tenant cap is a soft alert: we still answer, and we log.
 */
import { env, logger, RateLimitedError } from '@chatninja/shared';

import { redis } from '../queue';

const VISITOR_WINDOW_SEC = 10 * 60;
const TENANT_WINDOW_SEC = 60 * 60;

export interface RateLimitDecision {
  visitorCount: number;
  tenantCount: number;
  requiresTurnstile: boolean;
}

async function incrWindow(key: string, windowSec: number): Promise<number> {
  const client = redis();
  const count = await client.incr(key);
  if (count === 1) await client.expire(key, windowSec);
  return count;
}

export async function checkChatRateLimit(options: {
  botId: string;
  accountId: string;
  sid: string;
  visitorLimit?: number;
}): Promise<RateLimitDecision> {
  const visitorLimit = options.visitorLimit ?? env().RATE_LIMIT_VISITOR_PER_10M;
  const tenantLimit = env().RATE_LIMIT_TENANT_PER_HOUR;
  const visitorKey = `rl:visitor:${options.botId}:${options.sid}`;
  const tenantKey = `rl:tenant:${options.accountId}:hour`;

  const [visitorCount, tenantCount] = await Promise.all([
    incrWindow(visitorKey, VISITOR_WINDOW_SEC),
    incrWindow(tenantKey, TENANT_WINDOW_SEC),
  ]);

  if (tenantCount === tenantLimit + 1) {
    logger().warn(
      { accountId: options.accountId, tenantCount },
      'tenant hourly message cap reached (soft)',
    );
  }

  return {
    visitorCount,
    tenantCount,
    requiresTurnstile: visitorCount > visitorLimit,
  };
}

export function assertTurnstileAllowed(hasToken: boolean): void {
  if (hasToken) return;
  throw new RateLimitedError(60, 'Too many messages. Complete the captcha to continue.');
}

/** Test hook: the S4 suite uses token `pass`. Empty secret in test accepts `pass` only. */
export async function verifyTurnstile(token: string, ip: string | null): Promise<boolean> {
  const secret = env().TURNSTILE_SECRET_KEY;
  if (secret === '' || secret === 'test') return token === 'pass';

  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set('remoteip', ip);
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body,
  });
  const json = (await response.json()) as { success?: boolean };
  return json.success === true;
}

export { VISITOR_WINDOW_SEC };
