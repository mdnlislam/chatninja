/** GET /api/v1/auth/me — who am I, in which account, with what role and entitlements. */
import { Account, Membership, runAsSystem } from '@chatninja/db';
import { NotFoundError } from '@chatninja/shared';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = withApi({}, async (ctx) => {
  const account = await Account.findById(ctx.session.accountId).lean();
  if (!account) throw new NotFoundError();

  // Every account this user can switch into. Cross-account by nature, so it reads the
  // membership collection unscoped and then only exposes ids the user is a member of.
  const { memberships, accounts } = await runAsSystem(
    'auth: list the accounts this user may switch into',
    async () => {
      const rows = await Membership.find({ userId: ctx.session.userId })
        .setOptions({ skipTenancy: true })
        .lean();
      return {
        memberships: rows,
        accounts: await Account.find({ _id: { $in: rows.map((m) => m.accountId) } })
          .setOptions({ skipTenancy: true })
          .select({ name: 1, slug: 1, tier: 1 })
          .lean(),
      };
    },
  );

  return json({
    user: { id: ctx.session.userId, email: ctx.session.email },
    account: {
      id: account._id.toHexString(),
      name: account.name,
      slug: account.slug,
      tier: account.tier,
      limits: account.limits,
      // A lean() result gives a plain object; a hydrated document gives a Map. Handle both:
      // which one arrives depends on how the document was fetched, and Object.fromEntries
      // throws on the plain object.
      features:
        account.features instanceof Map
          ? Object.fromEntries(account.features)
          : ((account.features ?? {}) as unknown as Record<string, boolean>),
    },
    role: ctx.session.role,
    accounts: accounts.map((a) => ({
      id: a._id.toHexString(),
      name: a.name,
      slug: a.slug,
      tier: a.tier,
      role: memberships.find((m) => m.accountId.equals(a._id))?.role,
    })),
  });
});
