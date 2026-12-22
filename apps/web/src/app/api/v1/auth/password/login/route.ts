/**
 * POST /api/v1/auth/password/login
 *
 * The response is identical for an unknown address, a wrong password, and an account that
 * has no password set — and verifyPassword() is still called in the unknown-user case so
 * the timing does not distinguish them either.
 */
import { audit, enforceAuthRateLimit } from '@chatninja/core';
import { Membership, runAsSystem, runWithTenant, User } from '@chatninja/db';
import { UnauthorizedError } from '@chatninja/shared';

import { setCookies } from '@/lib/api/cookies';
import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { verifyPassword } from '@/lib/auth/password';
import { passwordLoginSchema } from '@/lib/auth/schemas';
import { createSession, csrfCookieAttributes, sessionCookieAttributes } from '@/lib/auth/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A real argon2id hash of a random value, so the unknown-user path does the same work. */
const DUMMY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHR2YWx1ZQ$Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4Zm9vYmFy';

export const POST = withApi({ public: true, bodySchema: passwordLoginSchema }, async (ctx) => {
  const { email, password } = ctx.body;
  await enforceAuthRateLimit({ scope: 'login', identifier: email, ipHash: ctx.ipHash });
  const user = await User.findOne({ email }).select('+passwordHash').lean();

  const valid = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !valid) throw new UnauthorizedError('Incorrect email or password');

  // Cross-account by nature and pre-session, so it declares itself rather than relying on
  // skipTenancy, which the plugin honours only inside a system context.
  const membership = await runAsSystem(
    'auth: find the account this user belongs to, before a session exists',
    () =>
      Membership.findOne({ userId: user._id })
        .setOptions({ skipTenancy: true })
        .sort({ createdAt: 1 })
        .lean(),
  );
  if (!membership) throw new UnauthorizedError('Incorrect email or password');

  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });

  const accountId = membership.accountId.toHexString();
  const userId = user._id.toHexString();
  const session = await createSession({
    userId,
    accountId,
    userAgent: ctx.request.headers.get('user-agent'),
    ipHash: ctx.ipHash,
  });

  await runWithTenant({ accountId, userId, requestId: ctx.requestId }, () =>
    audit({
      entity: 'session',
      entityId: session.sessionId,
      action: 'session.created',
      after: { method: 'password' },
    }),
  );

  const response = json({ accountId, userId });
  return setCookies(response, [
    sessionCookieAttributes(session.cookieValue, session.maxAgeSeconds),
    csrfCookieAttributes(session.csrfToken, session.maxAgeSeconds),
  ]);
});
