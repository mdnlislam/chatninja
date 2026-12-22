/**
 * POST /api/v1/keys/:id/verify — re-check a key against its provider.
 *
 * docs/07-llm-gateway.md § Key vault. Needed because a key can go bad after it was saved:
 * revoked, expired, or out of credit. The dashboard offers this on any key showing
 * `invalid`, and the answer updates `status` and `lastVerifiedAt` on the row.
 */
import { audit } from '@chatninja/core';
import { isProviderError, verifyStoredKey } from '@chatninja/llm';
import { NotFoundError } from '@chatninja/shared';
import { Types } from 'mongoose';
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const paramsSchema = z.object({ id: z.string() });

export const POST = withApi({ permission: 'key:create', paramsSchema }, async (ctx) => {
  if (!Types.ObjectId.isValid(ctx.params.id)) throw new NotFoundError();

  try {
    const result = await verifyStoredKey(ctx.params.id);

    await audit({
      entity: 'providerKey',
      entityId: ctx.params.id,
      action: 'key.verified',
      after: { ok: result.ok, models: result.models.length },
    });

    return json({ ok: result.ok, models: result.models, error: result.error ?? null });
  } catch (error) {
    // A key that no longer exists is a 404, not a 500 — and never confirms another
    // account's id (docs/16 § Abuse controls).
    if (
      isProviderError(error) &&
      error.code === 'key_invalid' &&
      error.message.includes('not found')
    ) {
      throw new NotFoundError();
    }
    throw error;
  }
});
