/** POST /api/v1/auth/signup — create a user, an account, its owner membership and its DEK. */
import { audit, enforceAuthRateLimit } from '@chatninja/core';
import { runWithTenant } from '@chatninja/db';

import { setCookies } from '@/lib/api/cookies';
import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { signupSchema } from '@/lib/auth/schemas';
import { csrfCookieAttributes, createSession, sessionCookieAttributes } from '@/lib/auth/session';
import { signup } from '@/lib/auth/signup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withApi({ public: true, bodySchema: signupSchema }, async (ctx) => {
  await enforceAuthRateLimit({
    scope: 'signup',
    identifier: ctx.body.email,
    ipHash: ctx.ipHash,
  });
  const result = await signup(ctx.body);

  const session = await createSession({
    userId: result.userId,
    accountId: result.accountId,
    userAgent: ctx.request.headers.get('user-agent'),
    ipHash: ctx.ipHash,
  });

  await runWithTenant(
    { accountId: result.accountId, userId: result.userId, requestId: ctx.requestId },
    () =>
      audit({
        entity: 'account',
        entityId: result.accountId,
        action: 'account.created',
        after: { slug: result.slug },
      }),
  );

  const response = json({ accountId: result.accountId, slug: result.slug }, { status: 201 });
  return setCookies(response, [
    sessionCookieAttributes(session.cookieValue, session.maxAgeSeconds),
    csrfCookieAttributes(session.csrfToken, session.maxAgeSeconds),
  ]);
});
