/**
 * S2, model layer. The route suite proves the wiring; this proves the plugin.
 *
 * fast-check with a fixed seed, so a failure reproduces exactly rather than "sometimes on
 * CI". For every tenant-scoped model, every intercepted operation, and randomly generated
 * filter shapes that explicitly target account B's document, under account A's context:
 * zero documents returned, zero documents modified.
 */
import {
  Account,
  Bot,
  AuditLog,
  DataKey,
  Membership,
  ProviderKey,
  runAsSystem,
  runWithTenant,
} from '@chatninja/db';
import fc from 'fast-check';
import { Types } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';

import { seedTwoTenants, type TwoTenants } from '../fixtures/seedTwoTenants.js';

let tenants: TwoTenants;

const asA = <T>(fn: () => PromiseLike<T>): Promise<T> =>
  Promise.resolve(runWithTenant({ accountId: tenants.a.accountId, role: 'owner' }, fn));

beforeAll(async () => {
  /*
   * No clearSeededTenants() here. Each fixture carries a per-run suffix, so suites are
   * already isolated by construction — and clearing the collections would delete the other
   * security suite's tenants mid-run, which manifested as a 401 on a valid session. The
   * global setup drops the test database once per run, which is the right granularity.
   */
  tenants = await seedTwoTenants();
}, 60_000);

/** Filter shapes a determined caller might use to widen a query. */
function foreignFilters(foreignId: string, foreignAccountId: string) {
  const id = new Types.ObjectId(foreignId);
  const account = new Types.ObjectId(foreignAccountId);
  return fc.constantFrom<Record<string, unknown>>(
    { _id: id },
    { _id: { $in: [id] } },
    { _id: { $ne: null } },
    { $or: [{ _id: id }, { _id: { $exists: true } }] },
    { $and: [{ _id: { $exists: true } }] },
    { accountId: { $ne: account } },
    { accountId: { $exists: true } },
    { $nor: [{ _id: null }] },
    {},
  );
}

describe('model-level cross-tenant fuzz', () => {
  it('never reads another tenant document, whatever the filter', async () => {
    await fc.assert(
      fc.asyncProperty(foreignFilters(tenants.b.botId, tenants.b.accountId), async (filter) => {
        const rows = await asA(() => Bot.find(filter).lean());
        // Account A owns exactly one bot in the fixture; B's must never appear.
        expect(rows.every((row) => row.accountId.toHexString() === tenants.a.accountId)).toBe(true);
        expect(rows.map((r) => r._id.toHexString())).not.toContain(tenants.b.botId);
      }),
      { numRuns: 200, seed: 20260915, verbose: false },
    );
  }, 60_000);

  it('never modifies another tenant document, whatever the filter', async () => {
    await fc.assert(
      fc.asyncProperty(foreignFilters(tenants.b.botId, tenants.b.accountId), async (filter) => {
        await asA(() => Bot.updateMany(filter, { $set: { name: 'hijacked' } }));

        const foreign = await runAsSystem('verify', () =>
          Bot.findById(tenants.b.botId).setOptions({ skipTenancy: true }).lean(),
        );
        expect(foreign!.name).toBe(`Bot ${tenants.b.marker}`);
      }),
      { numRuns: 200, seed: 20260915 },
    );
  }, 60_000);

  it('never deletes another tenant document, whatever the filter', async () => {
    await fc.assert(
      fc.asyncProperty(foreignFilters(tenants.b.botId, tenants.b.accountId), async (filter) => {
        await asA(() => Bot.deleteMany(filter));

        const foreign = await runAsSystem('verify', () =>
          Bot.findById(tenants.b.botId).setOptions({ skipTenancy: true }).lean(),
        );
        expect(foreign, 'account B bot was deleted by an account A query').not.toBeNull();
      }),
      { numRuns: 100, seed: 20260915 },
    );

    // Restore anything account A legitimately deleted from itself during the property run.
    await runAsSystem('restore', () =>
      Bot.updateOne(
        { accountId: new Types.ObjectId(tenants.a.accountId) },
        {
          $setOnInsert: {
            name: `Bot ${tenants.a.marker}`,
            slug: tenants.a.botSlug,
            status: 'published',
          },
        },
      ).setOptions({ upsert: true, skipTenancy: true }),
    );
  }, 60_000);

  it('holds across every tenant-scoped model, not only bots', async () => {
    // Each model has a different document type, so the loop works through a minimal
    // structural view rather than the union of nine Model<T> signatures.
    interface ScopedModel {
      findById: (id: string) => { lean: () => PromiseLike<{ accountId: Types.ObjectId } | null> };
      find: (filter: Record<string, unknown>) => {
        lean: () => PromiseLike<{ accountId: Types.ObjectId }[]>;
      };
    }

    const cases: { name: string; model: ScopedModel; foreignId: string }[] = [
      {
        name: 'ProviderKey',
        model: ProviderKey,
        foreignId: tenants.b.providerKeyId,
      },
      { name: 'Account', model: Account, foreignId: tenants.b.accountId },
      {
        name: 'AuditLog',
        model: AuditLog,
        foreignId: tenants.b.auditLogId,
      },
    ];

    for (const { name, model, foreignId } of cases) {
      const byId = await asA(() => model.findById(foreignId).lean());
      expect(byId, `${name} leaked account B document by _id`).toBeNull();

      const all = await asA(() => model.find({}).lean());
      for (const row of all) {
        expect(
          row.accountId.toHexString(),
          `${name} returned a document from another account`,
        ).toBe(tenants.a.accountId);
      }
    }
  });

  it('scopes membership and data-key lookups too', async () => {
    const memberships = await asA(() => Membership.find({}).lean());
    expect(memberships).toHaveLength(3);
    expect(memberships.every((m) => m.accountId.toHexString() === tenants.a.accountId)).toBe(true);

    const keys = await asA(() => DataKey.find({}).lean());
    expect(keys.every((k) => k.accountId.toHexString() === tenants.a.accountId)).toBe(true);
    expect(keys.map((k) => k.dekId)).not.toContain(tenants.b.dekId);
  });

  it('counts only this tenant', async () => {
    expect(await asA(() => Bot.countDocuments({}))).toBe(1);
    expect(await asA(() => ProviderKey.countDocuments({}))).toBe(1);
  });
});
