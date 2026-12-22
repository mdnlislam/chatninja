/** POST /api/v1/auth/logout-all — revoke every session this user holds, on every device. */
import { audit } from '@chatninja/core';
import { env } from '@chatninja/shared';

import { clearCookies } from '@/lib/api/cookies';
import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { csrfCookieName, revokeAllSessionsForUser, sessionCookieName } from '@/lib/auth/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withApi({}, async (ctx) => {
  const revoked = await revokeAllSessionsForUser(ctx.session.userId);
  await audit({
    entity: 'user',
    entityId: ctx.session.userId,
    action: 'session.revoked_all',
    after: { count: revoked },
  });

  return clearCookies(
    json({ status: 'signed_out', revoked }),
    [sessionCookieName(), csrfCookieName()],
    env().COOKIE_DOMAIN,
  );
});
