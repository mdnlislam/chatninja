/**
 * The gateway's own guarantees, which no adapter can provide:
 *   - docs/04 § Invariants 4: trial messages never exceed the cap, enforced before the call;
 *   - docs/04 § Invariants 5: every provider call writes a usageEvents row, even on failure;
 *   - docs/07 G3: a 401 marks the key invalid, with an owner-only detail;
 *   - docs/07 G2: the key never reaches a log line.
 */
import { redis } from '@chatninja/core';
import { encryptField } from '@chatninja/core/vault';
import { ProviderKey, runAsSystem, runWithTenant, UsageEvent } from '@chatninja/db';
import { createLogger, REDACTED, resetEnv } from '@chatninja/shared';
import { Types } from 'mongoose';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { startMockProvider, type MockProvider } from '../test/mockProvider';

import {
  chat,
  embed,
  resolveKey,
  TrialExhaustedError,
  trialMessagesUsed,
  verifyStoredKey,
} from './gateway';

const accountId = new Types.ObjectId().toHexString();
const CUSTOMER_KEY = 'sk-customer-key-0123456789abcdefghij';
const TRIAL_KEY = 'sk-trial-key-9876543210zyxwvutsrq';

let mock: MockProvider;

const asAccount = <T>(fn: () => PromiseLike<T>): Promise<T> =>
  Promise.resolve(runWithTenant({ accountId }, fn));

async function seedKey(overrides: Record<string, unknown> = {}): Promise<string> {
  const id = new Types.ObjectId();
  const encryptedSecret = await asAccount(() =>
    encryptField('providerKeys', 'encryptedSecret', CUSTOMER_KEY, accountId),
  );

  await runAsSystem('test: seed provider key', () =>
    ProviderKey.insertMany([
      {
        _id: id,
        accountId: new Types.ObjectId(accountId),
        provider: 'openai',
        kind: 'chat',
        label: 'Test key',
        baseUrl: `${mock.url}/v1`,
        encryptedSecret,
        last4: CUSTOMER_KEY.slice(-4),
        status: 'ok',
        ...overrides,
      },
    ]),
  );
  return id.toHexString();
}

const drain = async (stream: AsyncIterable<{ text?: string }>): Promise<string> => {
  let text = '';
  for await (const delta of stream) text += delta.text ?? '';
  return text;
};

beforeEach(async () => {
  mock = await startMockProvider();
  process.env['TRIAL_OPENAI_KEY'] = TRIAL_KEY;
  process.env['TRIAL_MESSAGE_CAP'] = '3';
  resetEnv();

  await runAsSystem('test: reset', async () => {
    await ProviderKey.deleteMany({}).setOptions({ skipTenancy: true });
    await UsageEvent.deleteMany({}).setOptions({ skipTenancy: true });
  });
  await redis().del(`trial:${accountId}`);
});

afterAll(async () => {
  process.env['TRIAL_OPENAI_KEY'] = '';
  resetEnv();
  await mock?.close();
});

describe('key resolution', () => {
  it('decrypts the customer key from the vault', async () => {
    const keyId = await seedKey();
    const resolved = await asAccount(() => resolveKey({ keyId, kind: 'chat' }));

    expect(resolved.trial).toBe(false);
    expect(resolved.provider).toBe('openai');
    // A Secret, never a bare string.
    expect(String(resolved.secret)).toBe(REDACTED);
    expect(resolved.secret.reveal()).toBe(CUSTOMER_KEY);
  });

  it('refuses to fall back to the trial key unless asked', async () => {
    await expect(asAccount(() => resolveKey({ kind: 'chat' }))).rejects.toThrow(
      /no AI key connected/i,
    );
  });

  it('uses the trial key only when explicitly allowed', async () => {
    const resolved = await asAccount(() => resolveKey({ kind: 'chat', allowTrial: true }));
    expect(resolved.trial).toBe(true);
    expect(resolved.keyId).toBeNull();
  });
});

describe('trial cap (docs/04 § Invariants 4)', () => {
  it('stops at the cap and never exceeds it', async () => {
    const trialKey = await asAccount(() => resolveKey({ kind: 'chat', allowTrial: true }));
    const request = { messages: [{ role: 'user' as const, content: 'hi' }], model: 'gpt-4o-mini' };
    const context = { kind: 'chat' as const };

    // The mock is reached through the trial key's default base URL, so point it at the mock.
    const withMock = { ...trialKey, baseUrl: `${mock.url}/v1` };

    for (let i = 0; i < 3; i++) {
      await asAccount(() => drain(chat(request, withMock, context)));
    }
    expect(await trialMessagesUsed(accountId)).toBe(3);

    await expect(asAccount(() => drain(chat(request, withMock, context)))).rejects.toThrow(
      TrialExhaustedError,
    );

    // The rejected attempt must not have consumed a message.
    expect(await trialMessagesUsed(accountId)).toBe(3);
  }, 30_000);

  it('counts concurrent attempts without letting the cap slip', async () => {
    const trialKey = await asAccount(() => resolveKey({ kind: 'chat', allowTrial: true }));
    const withMock = { ...trialKey, baseUrl: `${mock.url}/v1` };
    const request = { messages: [{ role: 'user' as const, content: 'hi' }], model: 'gpt-4o-mini' };

    const attempts = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        asAccount(() => drain(chat(request, withMock, { kind: 'chat' as const }))),
      ),
    );

    // INCR-then-compare means at most `cap` succeed, whatever the interleaving.
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(3);
    expect(await trialMessagesUsed(accountId)).toBe(3);
  }, 30_000);
});

describe('usage rows (docs/04 § Invariants 5)', () => {
  it('writes one row per successful call, with an estimated cost', async () => {
    const keyId = await seedKey();
    const key = await asAccount(() => resolveKey({ keyId, kind: 'chat' }));
    mock.set({ tokens: ['hi'], tokensIn: 1_000_000, tokensOut: 100_000 });

    await asAccount(() =>
      drain(
        chat({ messages: [{ role: 'user', content: 'hi' }], model: 'gpt-4o' }, key, {
          kind: 'chat',
        }),
      ),
    );

    const rows = await asAccount(() => UsageEvent.find({}).lean());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'chat',
      provider: 'openai',
      model: 'gpt-4o',
      tokensIn: 1_000_000,
      tokensOut: 100_000,
      estCostCents: 350,
      costUnknown: false,
      error: null,
      trial: false,
    });
  });

  it('writes a row for a FAILED call too, with tokensOut zero and the error code', async () => {
    const keyId = await seedKey();
    const key = await asAccount(() => resolveKey({ keyId, kind: 'chat' }));
    mock.set({ status: 401, errorBody: 'invalid key' });

    await expect(
      asAccount(() =>
        drain(
          chat({ messages: [{ role: 'user', content: 'hi' }], model: 'gpt-4o-mini' }, key, {
            kind: 'chat',
          }),
        ),
      ),
    ).rejects.toThrow();

    const rows = await asAccount(() => UsageEvent.find({}).lean());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tokensOut: 0, error: 'key_invalid' });
  });

  it('flags a cost it cannot compute rather than recording zero', async () => {
    const keyId = await seedKey();
    const key = await asAccount(() => resolveKey({ keyId, kind: 'chat' }));
    mock.set({ tokens: ['hi'], tokensIn: 500, tokensOut: 500 });

    await asAccount(() =>
      drain(
        chat({ messages: [{ role: 'user', content: 'hi' }], model: 'some-selfhosted-model' }, key, {
          kind: 'chat',
        }),
      ),
    );

    const row = (await asAccount(() => UsageEvent.findOne({}).lean()))!;
    expect(row.estCostCents).toBeNull();
    expect(row.costUnknown).toBe(true);
  });

  it('estimates output tokens when the endpoint reports none', async () => {
    const keyId = await seedKey();
    const key = await asAccount(() => resolveKey({ keyId, kind: 'chat' }));
    mock.set({ tokens: ['abcd', 'efgh'], omitUsage: true });

    await asAccount(() =>
      drain(
        chat({ messages: [{ role: 'user', content: 'hi' }], model: 'gpt-4o-mini' }, key, {
          kind: 'chat',
        }),
      ),
    );

    const row = (await asAccount(() => UsageEvent.findOne({}).lean()))!;
    expect(row.tokensOut).toBeGreaterThan(0);
  });

  it('records an embed call under its own kind', async () => {
    const keyId = await seedKey();
    const key = await asAccount(() => resolveKey({ keyId, kind: 'embedding' }));
    mock.set({});

    const result = await asAccount(() =>
      embed({ texts: ['a', 'b'], model: 'text-embedding-3-small' }, key, { kind: 'embed' }),
    );
    expect(result.vectors).toHaveLength(2);

    const row = (await asAccount(() => UsageEvent.findOne({}).lean()))!;
    expect(row.kind).toBe('embed');
  });
});

describe('G3: an invalid key is marked invalid', () => {
  it('flips status to invalid and stores an owner-only detail', async () => {
    const keyId = await seedKey();
    const key = await asAccount(() => resolveKey({ keyId, kind: 'chat' }));
    mock.set({ status: 401, errorBody: `{"error":{"message":"bad key ${CUSTOMER_KEY}"}}` });

    await expect(
      asAccount(() =>
        drain(
          chat({ messages: [{ role: 'user', content: 'hi' }], model: 'gpt-4o-mini' }, key, {
            kind: 'chat',
          }),
        ),
      ),
    ).rejects.toThrow();

    const record = (await asAccount(() => ProviderKey.findById(keyId).lean()))!;
    expect(record.status).toBe('invalid');
    // The provider echoed the key into its error; the stored detail must not contain it.
    expect(record.statusDetail ?? '').not.toContain(CUSTOMER_KEY);
  });

  it('verifyStoredKey records the outcome on the row', async () => {
    const keyId = await seedKey({ status: 'unverified' });
    mock.set({ models: ['gpt-4o-mini'] });

    const result = await asAccount(() => verifyStoredKey(keyId));
    expect(result.ok).toBe(true);

    const record = (await asAccount(() => ProviderKey.findById(keyId).lean()))!;
    expect(record.status).toBe('ok');
    expect(record.lastVerifiedAt).toBeInstanceOf(Date);
  });
});

describe('G2: the key never reaches a log line', () => {
  it('stays out of the logs across a failing call', async () => {
    const lines: string[] = [];
    const { setLogger } = await import('@chatninja/shared');
    const restore = setLogger(
      createLogger({ level: 'trace', stream: { write: (line: string) => void lines.push(line) } }),
    );

    try {
      const keyId = await seedKey();
      const key = await asAccount(() => resolveKey({ keyId, kind: 'chat' }));
      mock.set({ status: 401, errorBody: `{"error":"invalid key ${CUSTOMER_KEY}"}` });

      await expect(
        asAccount(() =>
          drain(
            chat({ messages: [{ role: 'user', content: 'hi' }], model: 'gpt-4o-mini' }, key, {
              kind: 'chat',
            }),
          ),
        ),
      ).rejects.toThrow();

      const output = lines.join('\n');
      expect(output).not.toContain(CUSTOMER_KEY);
      expect(output).not.toContain(TRIAL_KEY);
      // And prove the logger actually ran, so a green result cannot mean "logged nothing".
      expect(output).toContain('provider call failed');
    } finally {
      restore();
    }
  });
});
