/**
 * Per-account envelope encryption, and the ONLY place field ciphertext is produced or read.
 *
 * docs/07-llm-gateway.md § Key vault · docs/16-security-abuse-privacy.md § Secrets
 *
 *   MASTER_KEY  ──wraps──▶  account DEK  ──encrypts──▶  field ciphertext
 *
 * Rotating `MASTER_KEY` therefore re-wraps a handful of DEKs and touches no field
 * ciphertext at all — that is the entire point of the envelope. (Whoever later writes a job
 * that re-encrypts every field has misunderstood this; the re-wrap job says so too.)
 *
 * AAD is `${accountId}|${collection}|${field}`, which binds a blob to its exact location:
 * a ciphertext copied into another field, another document, or another account fails to
 * authenticate even for someone with full database write access.
 *
 * Decryption is confined to this module and to packages/llm/src (the gateway's key
 * resolver) by an ESLint no-restricted-imports zone over the raw primitives.
 */
import { inspect } from 'node:util';

import { DataKey, requireAccountId, runAsSystem, runWithTenant } from '@chatninja/db';
import { REDACTED } from '@chatninja/shared';
import { decrypt, encrypt, generateKey, type Envelope } from '@chatninja/shared/crypto';
import { Types } from 'mongoose';

import { activeMasterKey, masterKeyById } from './masterKey';
import { Secret } from './secret';

/** The stored shape of an encrypted field (docs/04 § providerKeys). */
export interface FieldCiphertext extends Envelope {
  dekId: string;
}

/**
 * Binds a ciphertext to its exact location.
 *
 * The separator is rejected inside the parts rather than escaped: with plain concatenation
 * `(acct, 'bots', 'apiKey|x')` and `(acct, 'bots|apiKey', 'x')` produce the same AAD, so a
 * blob could be decrypted as the wrong field. Both arguments are compile-time literals at
 * every call site today, so this can only fire on a future mistake — which is exactly when
 * it is worth having.
 */
function aad(accountId: string, collection: string, field: string): string {
  for (const [name, part] of [
    ['collection', collection],
    ['field', field],
  ] as const) {
    if (part.includes('|')) {
      throw new Error(`Encryption ${name} name may not contain "|": received "${part}"`);
    }
  }
  return `${accountId}|${collection}|${field}`;
}

/**
 * A DEK held in memory.
 *
 * The provider key is wrapped in a `Secret`, but the DEK that decrypts it was a bare Buffer in
 * a module-level Map — and `console.log(dekCache)`, an APM heap snapshot or a crash dump would
 * have emitted every tenant's key material at once (a Buffer serializes to
 * `{type:'Buffer',data:[...]}`, which is the key). Wrapping it means the accidental paths all
 * print `[redacted]`; `.bytes` is the deliberate one.
 */
class KeyMaterial {
  readonly #bytes: Buffer;

  constructor(bytes: Buffer) {
    this.#bytes = bytes;
  }

  get bytes(): Buffer {
    return this.#bytes;
  }

  toString(): string {
    return REDACTED;
  }

  toJSON(): string {
    return REDACTED;
  }

  [inspect.custom](): string {
    return REDACTED;
  }
}

/** Per-process cache: a DEK is unwrapped once, not on every message. */
const dekCache = new Map<string, KeyMaterial>();

const cacheKey = (accountId: string, dekId: string) => `${accountId}:${dekId}`;

/**
 * The account's active DEK, creating one on first use.
 *
 * The `accountId_active_uniq` partial unique index is what makes this safe under
 * concurrency: two simultaneous first-encrypt calls both try to insert, one loses on the
 * unique index, and the loser re-reads the winner's key rather than leaving the account
 * with two active DEKs and its ciphertexts split between them.
 */
async function activeDek(accountId: string): Promise<{ dekId: string; key: Buffer }> {
  const existing = await DataKey.findOne({
    accountId: new Types.ObjectId(accountId),
    status: 'active',
  })
    .select('+wrapped')
    .lean();

  if (existing) {
    const cached = dekCache.get(cacheKey(accountId, existing.dekId));
    if (cached) return { dekId: existing.dekId, key: cached.bytes };

    const master = masterKeyById(existing.masterKeyId);
    const key = Buffer.from(
      decrypt(master.bytes, existing.wrapped, aad(accountId, 'dataKeys', 'wrapped')),
      'base64',
    );
    dekCache.set(cacheKey(accountId, existing.dekId), new KeyMaterial(key));
    return { dekId: existing.dekId, key };
  }

  const master = activeMasterKey();
  const key = generateKey();
  const dekId = `dek_${new Types.ObjectId().toHexString()}`;
  const wrapped = encrypt(
    master.bytes,
    key.toString('base64'),
    aad(accountId, 'dataKeys', 'wrapped'),
  );

  try {
    await DataKey.create([
      {
        accountId: new Types.ObjectId(accountId),
        dekId,
        wrapped,
        masterKeyId: master.id,
        status: 'active',
      },
    ]);
  } catch (error) {
    // Lost the race on accountId_active_uniq: adopt the winner's key.
    if ((error as { code?: number }).code === 11000) return activeDek(accountId);
    throw error;
  }

  dekCache.set(cacheKey(accountId, dekId), new KeyMaterial(key));
  return { dekId, key };
}

/** Unwraps a specific generation, for reading an older ciphertext. */
async function dekById(accountId: string, dekId: string): Promise<Buffer> {
  const cached = dekCache.get(cacheKey(accountId, dekId));
  if (cached) return cached.bytes;

  const record = await DataKey.findOne({ accountId: new Types.ObjectId(accountId), dekId })
    .select('+wrapped')
    .lean();
  if (!record) throw new Error(`No data key ${dekId} for account ${accountId}`);

  const master = masterKeyById(record.masterKeyId);
  const key = Buffer.from(
    decrypt(master.bytes, record.wrapped, aad(accountId, 'dataKeys', 'wrapped')),
    'base64',
  );
  dekCache.set(cacheKey(accountId, dekId), new KeyMaterial(key));
  return key;
}

/** Ensures the account has an active DEK. Called during signup, inside its transaction. */
export async function ensureAccountDek(accountId: string): Promise<string> {
  return (await activeDek(accountId)).dekId;
}

export async function encryptField(
  collection: string,
  field: string,
  plaintext: string | Secret,
  accountId = requireAccountId('encryptField'),
): Promise<FieldCiphertext> {
  const { dekId, key } = await activeDek(accountId);
  const value = plaintext instanceof Secret ? plaintext.reveal() : plaintext;
  return { ...encrypt(key, value, aad(accountId, collection, field)), dekId };
}

/**
 * Returns a `Secret`, never a bare string — so the plaintext cannot reach a log or a
 * response without an explicit `.reveal()` at the point of use.
 */
export async function decryptField(
  collection: string,
  field: string,
  ciphertext: FieldCiphertext,
  accountId = requireAccountId('decryptField'),
): Promise<Secret> {
  const key = await dekById(accountId, ciphertext.dekId);
  return new Secret(
    decrypt(key, ciphertext, aad(accountId, collection, field)),
    `${collection}.${field}`,
  );
}

/**
 * Re-wraps one account's DEKs under the active master key. Compare-and-set on
 * `masterKeyId`, so a re-run is a no-op and the job is safely interruptible.
 *
 * Field ciphertexts are NOT touched — only the wrapping of the key that encrypts them.
 */
export async function rewrapAccountDeks(accountId: string): Promise<number> {
  // Scoped to the account being re-wrapped, not run as system: the job iterates accounts,
  // but each account's keys are read and written under that account's own scope, so a bug
  // in the iteration cannot turn into a cross-tenant write.
  return runWithTenant({ accountId, requestId: 'dek.rewrap' }, () => rewrapOneAccount(accountId));
}

async function rewrapOneAccount(accountId: string): Promise<number> {
  const target = activeMasterKey();
  const stale = await DataKey.find({
    accountId: new Types.ObjectId(accountId),
    masterKeyId: { $ne: target.id },
  })
    .select('+wrapped')
    .lean();

  let rewrapped = 0;
  for (const record of stale) {
    const source = masterKeyById(record.masterKeyId);
    const dekAad = aad(accountId, 'dataKeys', 'wrapped');
    const plainDek = decrypt(source.bytes, record.wrapped, dekAad);
    const wrapped = encrypt(target.bytes, plainDek, dekAad);

    const result = await DataKey.updateOne(
      { _id: record._id, masterKeyId: record.masterKeyId },
      { $set: { wrapped, masterKeyId: target.id } },
    );
    if (result.modifiedCount === 1) rewrapped += 1;
  }
  return rewrapped;
}

/** Accounts still holding a DEK wrapped by an older master key. */
export async function accountsPendingRewrap(
  limit: number,
  afterAccountId?: string,
): Promise<string[]> {
  const target = activeMasterKey();
  return runAsSystem('vault: scan for DEKs pending re-wrap', async () => {
    const filter: Record<string, unknown> = { masterKeyId: { $ne: target.id } };
    if (afterAccountId) filter['accountId'] = { $gt: new Types.ObjectId(afterAccountId) };

    const rows = await DataKey.find(filter)
      .setOptions({ skipTenancy: true })
      .sort({ accountId: 1 })
      .limit(limit)
      .select({ accountId: 1 })
      .lean();
    return [...new Set(rows.map((r) => r.accountId.toHexString()))];
  });
}

/** Test hook: the cache would otherwise hide a rotation from a later assertion. */
export function clearDekCache(): void {
  dekCache.clear();
}
