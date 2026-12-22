/**
 * GET · PATCH /api/v1/accounts — docs/09 § Settings → Account.
 *
 * Singular by design: the route acts on the session's ACTIVE account, and there is no id in
 * the path to get wrong. Switching accounts is `/api/v1/accounts/switch`, which is the only
 * way the target changes.
 *
 * `tier`, `features` and `limits` are readable and not writable. They are set by a Stripe
 * webhook (E7); accepting them from a body would make the paywall a client-side suggestion.
 */
import { audit } from '@chatninja/core';
import { Account } from '@chatninja/db';
import type { AccountDocument } from '@chatninja/db/models';
import { NotFoundError } from '@chatninja/shared';
import type { Types } from 'mongoose';
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    /** docs/04 § accounts: the enum is fixed; null means keep forever. */
    retentionDays: z.union([z.literal(30), z.literal(90), z.literal(365), z.null()]),
  })
  .partial();

function serialize(account: AccountDocument & { _id: Types.ObjectId }) {
  // A hydrated document gives a Map; a lean() result gives a plain object.
  const features: Record<string, boolean> =
    account.features instanceof Map ? Object.fromEntries(account.features) : account.features;
  return {
    id: account._id.toHexString(),
    name: account.name,
    slug: account.slug,
    tier: account.tier,
    features,
    limits: account.limits,
    trial: { used: account.trial.messagesUsed, cap: account.trial.messagesCap },
    retentionDays: account.retentionDays ?? null,
    // Whether an identity secret exists — never the secret, which is select:false anyway.
    identityConfigured: account.identitySetAt != null,
    identitySetAt: account.identitySetAt ?? null,
  };
}

export const GET = withApi({ permission: 'account:read' }, async (ctx) => {
  const account = await Account.findById(ctx.session.accountId).lean();
  if (!account) throw new NotFoundError();
  return json({ account: serialize(account) });
});

export const PATCH = withApi(
  { permission: 'account:update', bodySchema: updateSchema },
  async (ctx) => {
    const before = await Account.findById(ctx.session.accountId).lean();
    if (!before) throw new NotFoundError();

    const updates: Record<string, unknown> = {};
    if (ctx.body.name !== undefined) updates['name'] = ctx.body.name;
    if (ctx.body.retentionDays !== undefined) updates['retentionDays'] = ctx.body.retentionDays;

    const after = await Account.findOneAndUpdate({ _id: before._id }, { $set: updates }).setOptions(
      { returnDocument: 'after', lean: true },
    );
    if (!after) throw new NotFoundError();

    await audit({
      entity: 'account',
      entityId: before._id.toHexString(),
      action: 'account.updated',
      before: { name: before.name, retentionDays: before.retentionDays },
      after: { name: after.name, retentionDays: after.retentionDays },
    });

    return json({ account: serialize(after) });
  },
);
