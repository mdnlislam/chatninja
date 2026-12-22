/**
 * The gateway: the one path from application code to a model provider.
 *
 * It owns the four things no adapter should:
 *   1. resolving the customer's key from the vault (CLAUDE.md rule 1: every model call uses
 *      the customer's key — we never proxy inference on our own, except the trial key);
 *   2. the 50-message trial cap, enforced BEFORE the provider call (docs/04 § Invariants 4);
 *   3. a usageEvents row for every call, including failures (docs/04 § Invariants 5);
 *   4. marking a key invalid on a 401 (docs/07 G3).
 *
 * docs/07-llm-gateway.md is authoritative for all of it.
 */
import { redis } from '@chatninja/core';
import { decryptField, type Secret } from '@chatninja/core/vault';
import { bindToTenant, ProviderKey, requireAccountId, UsageEvent } from '@chatninja/db';
import { AppError, env, logger } from '@chatninja/shared';
import { Types } from 'mongoose';

import { isProviderError, ProviderError } from './errors';
import { estimateCostCents, findModel } from './models';
import { adapterFor } from './registry';
import type {
  ChatRequest,
  Delta,
  EmbedRequest,
  EmbedResult,
  ProviderId,
  VerifyResult,
} from './types';

export interface ResolvedKey {
  secret: Secret;
  provider: ProviderId;
  baseUrl: string | undefined;
  keyId: string | null;
  /** True when this is our shared trial key rather than the customer's. */
  trial: boolean;
}

export class TrialExhaustedError extends AppError {
  constructor(cap: number) {
    super(
      'trial_exhausted',
      402,
      `The ${cap}-message trial is used up. Connect your own AI key to continue.`,
    );
  }
}

/**
 * Resolves the key for a call: the customer's, or the trial key when the account has none
 * and still has trial messages left.
 *
 * The trial key is deliberately the only exception to BYOK, is limited to gpt-4o-mini, and
 * docs/02 restricts it to the playground — publishing a widget requires a real key.
 */
export async function resolveKey(options: {
  keyId?: string | null;
  kind: 'chat' | 'embedding';
  allowTrial?: boolean;
}): Promise<ResolvedKey> {
  const accountId = requireAccountId('resolveKey');

  if (options.keyId) {
    const record = await ProviderKey.findById(options.keyId).select('+encryptedSecret').lean();
    if (!record) {
      throw new ProviderError({
        code: 'key_invalid',
        provider: 'unknown',
        message: 'That AI key no longer exists',
      });
    }

    return {
      // decryptField returns a Secret; the plaintext is revealed once, inside the adapter.
      secret: await decryptField(
        'providerKeys',
        'encryptedSecret',
        record.encryptedSecret,
        accountId,
      ),
      provider: record.provider as ProviderId,
      baseUrl: record.baseUrl ?? undefined,
      keyId: record._id.toHexString(),
      trial: false,
    };
  }

  if (!options.allowTrial) {
    throw new ProviderError({
      code: 'key_invalid',
      provider: 'unknown',
      message: 'This bot has no AI key connected',
    });
  }

  const trialKey = env().TRIAL_OPENAI_KEY;
  if (trialKey === '') {
    throw new ProviderError({
      code: 'key_invalid',
      provider: 'openai',
      message: 'No trial key is configured on this deployment',
    });
  }

  const { Secret } = await import('@chatninja/core/vault');
  return {
    secret: new Secret(trialKey, 'trial'),
    provider: 'openai',
    baseUrl: undefined,
    keyId: null,
    trial: true,
  };
}

/** The Redis counter behind the trial cap (docs/04 § Redis keys: `trial:{accountId}`). */
export async function trialMessagesUsed(accountId: string): Promise<number> {
  const value = await redis().get(`trial:${accountId}`);
  return value === null ? 0 : Number(value);
}

/**
 * Consumes one trial message, or throws.
 *
 * INCR first and compare after, so two concurrent requests cannot both read 49 and both
 * proceed. Over-counting by one on a failed call is the right trade against letting the cap
 * be exceeded (docs/04 § Invariants 4).
 */
export async function consumeTrialMessage(accountId: string): Promise<number> {
  const cap = env().TRIAL_MESSAGE_CAP;
  const used = await redis().incr(`trial:${accountId}`);
  if (used > cap) {
    await redis().decr(`trial:${accountId}`);
    throw new TrialExhaustedError(cap);
  }
  return used;
}

export interface UsageContext {
  botId?: string | null;
  conversationId?: string | null;
  kind: 'chat' | 'embed' | 'crawl' | 'tool';
  cacheHit?: boolean;
}

async function recordUsage(options: {
  context: UsageContext;
  provider: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  trial: boolean;
  error?: string;
}): Promise<void> {
  const cents = estimateCostCents(options.tokensIn, options.tokensOut, options.model);

  await UsageEvent.create([
    {
      accountId: new Types.ObjectId(requireAccountId('recordUsage')),
      botId: options.context.botId ? new Types.ObjectId(options.context.botId) : null,
      conversationId: options.context.conversationId
        ? new Types.ObjectId(options.context.conversationId)
        : null,
      kind: options.context.kind,
      provider: options.provider,
      model: options.model,
      tokensIn: options.tokensIn,
      tokensOut: options.tokensOut,
      estCostCents: cents,
      // An unknown model yields a flagged null rather than a confidently wrong zero.
      costUnknown: cents === null,
      cacheHit: options.context.cacheHit ?? false,
      latencyMs: options.latencyMs,
      error: options.error ?? null,
      trial: options.trial,
      at: new Date(),
    },
  ]);
}

/** A 401 marks the key invalid, which is what surfaces the owner-only detail in docs/07 G3. */
async function markKeyInvalid(keyId: string | null, detail: string | undefined): Promise<void> {
  if (!keyId) return;
  await ProviderKey.updateOne(
    { _id: new Types.ObjectId(keyId) },
    { $set: { status: 'invalid', statusDetail: detail ?? null } },
  );
}

/**
 * Streams a chat completion, enforcing the trial cap up front and writing exactly one usage
 * row whether the call succeeds or fails.
 */
export function chat(
  request: ChatRequest,
  key: ResolvedKey,
  context: UsageContext,
): AsyncIterable<Delta> {
  // Bound synchronously: the generator body below does not run until the caller starts
  // draining, which for an SSE response is after the route handler has already returned.
  return bindToTenant(() => streamChat(request, key, context), 'gateway.chat');
}

async function* streamChat(
  request: ChatRequest,
  key: ResolvedKey,
  context: UsageContext,
): AsyncGenerator<Delta> {
  const accountId = requireAccountId('gateway.chat');
  if (key.trial) await consumeTrialMessage(accountId);

  const adapter = adapterFor(key.provider);
  const startedAt = Date.now();
  let tokensIn = 0;
  let tokensOut = 0;
  let textLength = 0;

  try {
    for await (const delta of adapter.chat(request, {
      key: key.secret,
      ...(key.baseUrl === undefined ? {} : { baseUrl: key.baseUrl }),
    })) {
      if (delta.text) textLength += delta.text.length;
      if (delta.usage) {
        tokensIn = delta.usage.tokensIn;
        tokensOut = delta.usage.tokensOut;
      }
      yield delta;
    }

    // Not every OpenAI-compatible endpoint returns usage. A rough estimate beats a zero,
    // and the dashboard is explicitly an estimate (docs/13).
    if (tokensOut === 0 && textLength > 0) tokensOut = Math.ceil(textLength / 4);

    await recordUsage({
      context,
      provider: key.provider,
      model: request.model,
      tokensIn,
      tokensOut,
      latencyMs: Date.now() - startedAt,
      trial: key.trial,
    });
  } catch (error) {
    if (isProviderError(error) && error.code === 'key_invalid') {
      await markKeyInvalid(key.keyId, error.detail);
    }

    await recordUsage({
      context,
      provider: key.provider,
      model: request.model,
      tokensIn,
      // docs/04 § Invariants 5: a failure still writes a row, with tokensOut = 0.
      tokensOut: 0,
      latencyMs: Date.now() - startedAt,
      trial: key.trial,
      error: isProviderError(error) ? error.code : 'unknown',
    });

    logger().warn(
      {
        provider: key.provider,
        model: request.model,
        code: isProviderError(error) ? error.code : 'unknown',
      },
      'provider call failed',
    );
    throw error;
  }
}

export async function embed(
  request: EmbedRequest,
  key: ResolvedKey,
  context: UsageContext,
): Promise<EmbedResult> {
  const adapter = adapterFor(key.provider);
  const startedAt = Date.now();

  try {
    const result = await adapter.embed(request, {
      key: key.secret,
      ...(key.baseUrl === undefined ? {} : { baseUrl: key.baseUrl }),
    });

    await recordUsage({
      context: { ...context, kind: 'embed' },
      provider: key.provider,
      model: request.model,
      tokensIn: result.usage.tokensIn,
      tokensOut: 0,
      latencyMs: Date.now() - startedAt,
      trial: key.trial,
    });
    return result;
  } catch (error) {
    if (isProviderError(error) && error.code === 'key_invalid') {
      await markKeyInvalid(key.keyId, error.detail);
    }
    await recordUsage({
      context: { ...context, kind: 'embed' },
      provider: key.provider,
      model: request.model,
      tokensIn: 0,
      tokensOut: 0,
      latencyMs: Date.now() - startedAt,
      trial: key.trial,
      error: isProviderError(error) ? error.code : 'unknown',
    });
    throw error;
  }
}

/**
 * Verifies a key and records the outcome on the row — docs/07 § Key vault: "verify on save,
 * one cheap call, store last4 and status".
 */
export async function verifyStoredKey(keyId: string): Promise<VerifyResult> {
  const accountId = requireAccountId('verifyStoredKey');
  const record = await ProviderKey.findById(keyId).select('+encryptedSecret').lean();
  if (!record)
    throw new ProviderError({ code: 'key_invalid', provider: 'unknown', message: 'Key not found' });

  const secret = await decryptField(
    'providerKeys',
    'encryptedSecret',
    record.encryptedSecret,
    accountId,
  );
  const adapter = adapterFor(record.provider as ProviderId);

  const result = await adapter.verify({
    key: secret,
    ...(record.baseUrl ? { baseUrl: record.baseUrl } : {}),
  });

  await ProviderKey.updateOne(
    { _id: record._id },
    {
      $set: {
        status: result.ok ? 'ok' : 'invalid',
        statusDetail: result.error ?? null,
        lastVerifiedAt: new Date(),
      },
    },
  );
  return result;
}

export { findModel };
