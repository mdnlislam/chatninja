/**
 * POST /api/v1/auth/password/set — set or change the signed-in user's password.
 *
 * Changing a password revokes every other session for that user, which is what makes a
 * password change an effective response to a suspected compromise.
 */
import { audit } from '@chatninja/core';
import { User } from '@chatninja/db';
import { UnauthorizedError } from '@chatninja/shared';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { setPasswordSchema } from '@/lib/auth/schemas';
import { revokeAllSessionsForUser } from '@/lib/auth/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withApi({ bodySchema: setPasswordSchema }, async (ctx) => {
  const user = await User.findById(ctx.session.userId).select('+passwordHash').lean();
  if (!user) throw new UnauthorizedError();

  // A user who already has a password must prove they know it; one who signed up via magic
  // link is setting a first password and has already proved control of the mailbox.
  if (user.passwordHash) {
    const ok = await verifyPassword(ctx.body.currentPassword ?? '', user.passwordHash);
    if (!ok) throw new UnauthorizedError('Current password is incorrect');
  }

  await User.updateOne(
    { _id: user._id },
    { $set: { passwordHash: await hashPassword(ctx.body.newPassword) } },
  );

  const revoked = await revokeAllSessionsForUser(ctx.session.userId);
  await audit({
    entity: 'user',
    entityId: ctx.session.userId,
    action: 'user.password_set',
    after: { sessionsRevoked: revoked },
  });

  return json({ status: 'updated', sessionsRevoked: revoked });
});
