/** POST /api/v1/auth/logout — revoke this session and clear its cookies. */
import { audit } from '@chatninja/core';
import { env } from '@chatninja/shared';

import { clearCookies } from '@/lib/api/cookies';
import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { csrfCookieName, revokeSession, sessionCookieName } from '@/lib/auth/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withApi({}, async (ctx) => {
  await revokeSession(ctx.session.sessionId);
  await audit({ entity: 'session', entityId: ctx.session.sessionId, action: 'session.revoked' });

  return clearCookies(
    json({ status: 'signed_out' }),
    [sessionCookieName(), csrfCookieName()],
    env().COOKIE_DOMAIN,
  );
});
