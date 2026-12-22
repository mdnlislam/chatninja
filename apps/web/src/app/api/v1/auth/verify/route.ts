/**
 * POST /api/v1/auth/verify — exchange a magic-link token for a session.
 *
 * Every failure mode (unknown, expired, already used) returns the same 401, so a token that
 * was already consumed cannot be distinguished from one that never existed.
 */
import { audit } from '@chatninja/core';
import { Membership, runAsSystem, runWithTenant, User } from '@chatninja/db';
import { UnauthorizedError } from '@chatninja/shared';

import { setCookies } from '@/lib/api/cookies';
import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { verifySchema } from '@/lib/auth/schemas';
import { createSession, csrfCookieAttributes, sessionCookieAttributes } from '@/lib/auth/session';
import { consumeLoginToken } from '@/lib/auth/tokens';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withApi({ public: true, bodySchema: verifySchema }, async (ctx) => {
  const consumed = await consumeLoginToken(ctx.body.token);
  if (!consumed) throw new UnauthorizedError('That sign-in link is no longer valid');

  const user = await User.findOne({ email: consumed.email }).lean();
  if (!user) throw new UnauthorizedError('That sign-in link is no longer valid');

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
  if (!membership) throw new UnauthorizedError('That account is no longer active');

  await User.updateOne(
    { _id: user._id },
    { $set: { lastLoginAt: new Date(), emailVerifiedAt: user.emailVerifiedAt ?? new Date() } },
  );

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
      after: { method: 'magic_link' },
    }),
  );

  const response = json({ accountId, userId });
  return setCookies(response, [
    sessionCookieAttributes(session.cookieValue, session.maxAgeSeconds),
    csrfCookieAttributes(session.csrfToken, session.maxAgeSeconds),
  ]);
});
