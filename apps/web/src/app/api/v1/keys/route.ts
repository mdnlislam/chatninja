/**
 * GET /api/v1/keys — list · POST /api/v1/keys — add a provider key.
 *
 * The S1 surface. A key is encrypted through the vault before it is stored, and the
 * response never contains the ciphertext or the plaintext — only `last4`. Three separate
 * controls make that true: `select: false` on the path, the model's toJSON transform, and
 * the explicit projection below.
 *
 * docs/07-llm-gateway.md § Key vault · docs/16 § Secrets.
 */
import { audit, encryptField } from '@chatninja/core';
import { ProviderKey } from '@chatninja/db';
import { KEY_KINDS, PROVIDERS } from '@chatninja/db/models';
import { verifyStoredKey } from '@chatninja/llm';
import { assertPublicUrl, logger, SsrfBlockedError, ValidationError } from '@chatninja/shared';
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Exactly the fields that are safe to return. Never a spread of the document. */
const SAFE_PROJECTION = {
  provider: 1,
  kind: 1,
  label: 1,
  baseUrl: 1,
  last4: 1,
  status: 1,
  lastVerifiedAt: 1,
  createdAt: 1,
} as const;

export const GET = withApi({ permission: 'key:read' }, async () => {
  const keys = await ProviderKey.find({}).select(SAFE_PROJECTION).lean();
  return json({
    keys: keys.map((key) => ({
      id: key._id.toHexString(),
      provider: key.provider,
      kind: key.kind,
      label: key.label,
      baseUrl: key.baseUrl,
      last4: key.last4,
      status: key.status,
      lastVerifiedAt: key.lastVerifiedAt,
    })),
  });
});

const createKeySchema = z.object({
  provider: z.enum([...PROVIDERS]),
  kind: z.enum([...KEY_KINDS]),
  label: z.string().trim().min(1).max(80),
  secret: z.string().trim().min(8).max(500),
  baseUrl: z.url().max(2048).optional(),
});

export const POST = withApi(
  { permission: 'key:create', bodySchema: createKeySchema },
  async (ctx) => {
    if (ctx.body.provider === 'openai_compatible' && !ctx.body.baseUrl) {
      throw new ValidationError('An OpenAI-compatible provider needs a base URL');
    }
    if (ctx.body.baseUrl) {
      try {
        await assertPublicUrl(ctx.body.baseUrl);
      } catch (error) {
        if (error instanceof SsrfBlockedError) throw new ValidationError(error.message);
        throw error;
      }
    }

    const encryptedSecret = await encryptField('providerKeys', 'encryptedSecret', ctx.body.secret);

    const [created] = await ProviderKey.create([
      {
        provider: ctx.body.provider,
        kind: ctx.body.kind,
        label: ctx.body.label,
        baseUrl: ctx.body.baseUrl ?? null,
        encryptedSecret,
        last4: ctx.body.secret.slice(-4),
        // Verification against the provider is E2's job (docs/07 § Key vault, "verify on save").
        status: 'unverified',
      },
    ]);

    /*
     * docs/07 § Key vault: "verify on save — one cheap call, store last4 and status".
     * Verification is best-effort: a provider outage must not stop the key being saved, or the
     * customer is blocked by someone else's incident. The row simply stays `unverified` and
     * the dashboard offers a retry.
     */
    let verified: { ok: boolean; models: string[] } = { ok: false, models: [] };
    try {
      verified = await verifyStoredKey(created!._id.toHexString());
    } catch (error) {
      logger().warn(
        { err: error, keyId: created!._id.toHexString() },
        'key verification could not run',
      );
    }

    // The audit row records that a key was added, never any part of the key itself.
    await audit({
      entity: 'providerKey',
      entityId: created!._id.toHexString(),
      action: 'key.created',
      after: {
        provider: ctx.body.provider,
        kind: ctx.body.kind,
        label: ctx.body.label,
        last4: created!.last4,
        verified: verified.ok,
      },
    });

    return json(
      {
        id: created!._id.toHexString(),
        provider: created!.provider,
        kind: created!.kind,
        label: created!.label,
        last4: created!.last4,
        status: verified.ok ? 'ok' : created!.status,
        verified: verified.ok,
        // Lets the builder populate its model picker straight after the key is added.
        models: verified.models,
      },
      { status: 201 },
    );
  },
);
