/**
 * POST /api/v1/accounts/identity — docs/09 § Settings → Identity: "HMAC secret, rotate".
 *
 * The secret is generated server-side and returned EXACTLY ONCE, in this response. It is
 * then encrypted under the account DEK and `select: false`, so no later request can read it
 * back — which is the property that makes "rotate" meaningful. A customer who loses it
 * rotates; there is no recovery path, and that is not an oversight.
 *
 * Rotation is immediate and unversioned: docs/08 § Identity says a mismatched HMAC is
 * "treated as unverified and logged", so the failure mode of an in-flight old signature is a
 * visitor who loses their verified badge, not one who is locked out.
 */
import { randomBytes } from 'node:crypto';

import { audit, encryptField } from '@chatninja/core';
import { Account } from '@chatninja/db';
import { NotFoundError } from '@chatninja/shared';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withApi({ permission: 'account:update' }, async (ctx) => {
  const account = await Account.findById(ctx.session.accountId).lean();
  if (!account) throw new NotFoundError();

  // 32 bytes, hex: the customer pastes this into their own server's HMAC-SHA256 call.
  const secret = randomBytes(32).toString('hex');
  const encrypted = await encryptField('accounts', 'identitySecret', secret);

  await Account.updateOne(
    { _id: account._id },
    { $set: { identitySecret: encrypted, identitySetAt: new Date() } },
  );

  await audit({
    entity: 'account',
    entityId: account._id.toHexString(),
    action: 'account.identity.rotated',
    // The secret itself never reaches the audit log, which is kept for two years.
    after: { rotated: true },
  });

  return json({ secret, rotated: account.identitySetAt !== null });
});
