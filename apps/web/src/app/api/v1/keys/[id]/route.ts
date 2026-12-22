/**
 * GET /api/v1/keys/:id · DELETE /api/v1/keys/:id
 *
 * A key belonging to another account answers 404, not 403: the tenancy plugin makes the
 * document invisible, and the handler cannot tell "not yours" from "does not exist" — which
 * is the property docs/16 § Abuse controls asks for.
 */
import { audit } from '@chatninja/core';
import { ProviderKey } from '@chatninja/db';
import { NotFoundError } from '@chatninja/shared';
import { Types } from 'mongoose';
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json, noContent } from '@/lib/api/problem';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const paramsSchema = z.object({ id: z.string() });

export const GET = withApi({ permission: 'key:read', paramsSchema }, async (ctx) => {
  if (!Types.ObjectId.isValid(ctx.params.id)) throw new NotFoundError();

  const key = await ProviderKey.findById(ctx.params.id)
    .select({ provider: 1, kind: 1, label: 1, baseUrl: 1, last4: 1, status: 1, lastVerifiedAt: 1 })
    .lean();
  if (!key) throw new NotFoundError();

  return json({
    id: key._id.toHexString(),
    provider: key.provider,
    kind: key.kind,
    label: key.label,
    baseUrl: key.baseUrl,
    last4: key.last4,
    status: key.status,
    lastVerifiedAt: key.lastVerifiedAt,
  });
});

export const DELETE = withApi({ permission: 'key:delete', paramsSchema }, async (ctx) => {
  if (!Types.ObjectId.isValid(ctx.params.id)) throw new NotFoundError();

  const deleted = await ProviderKey.findOneAndDelete({ _id: new Types.ObjectId(ctx.params.id) });
  if (!deleted) throw new NotFoundError();

  await audit({
    entity: 'providerKey',
    entityId: ctx.params.id,
    action: 'key.deleted',
    before: {
      provider: deleted.provider,
      kind: deleted.kind,
      label: deleted.label,
      last4: deleted.last4,
    },
  });

  return noContent();
});
