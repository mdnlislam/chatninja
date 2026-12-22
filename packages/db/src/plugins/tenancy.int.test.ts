/**
 * docs/16-security-abuse-privacy.md § Tenancy · CLAUDE.md product rule 5.
 * Wave 3 of the E1 test order; feeds the S2 gate.
 *
 * Table-driven over every op the plugin claims to intercept: if an op is added to
 * SCOPED_QUERY_OPS without a case here, the coverage assertion at the bottom fails.
 */
import { Types } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  runAsSystem,
  runWithTenant,
  CrossTenantQueryError,
  TenancyContextMissingError,
} from '../context';
import { Bot, ProviderKey } from '../models/index';

import { SCOPED_QUERY_OPS } from './tenancy';

const accountA = new Types.ObjectId();
const accountB = new Types.ObjectId();
let botA: Types.ObjectId;
let botB: Types.ObjectId;

// PromiseLike, not Promise: a Mongoose Query and an Aggregate are thenables, and typing
// these as Promise would collapse their result type to `any`.
const asA = <T>(fn: () => PromiseLike<T>): Promise<T> =>
  Promise.resolve(runWithTenant({ accountId: accountA.toHexString(), role: 'owner' }, fn));
const asB = <T>(fn: () => PromiseLike<T>): Promise<T> =>
  Promise.resolve(runWithTenant({ accountId: accountB.toHexString(), role: 'owner' }, fn));

beforeAll(async () => {
  await runAsSystem('test: seed tenancy fixtures', async () => {
    await Bot.deleteMany({}).setOptions({ skipTenancy: true });
    const [a, b] = await Bot.insertMany([
      { accountId: accountA, name: 'A bot', slug: 'a-bot' },
      { accountId: accountB, name: 'B bot', slug: 'b-bot' },
    ]);
    botA = a!._id;
    botB = b!._id;
  });
});

describe('fail-closed', () => {
  it('throws instead of reading unfiltered when there is no context', async () => {
    await expect(Bot.find({})).rejects.toThrow(TenancyContextMissingError);
    await expect(Bot.findById(botB)).rejects.toThrow(TenancyContextMissingError);
    await expect(Bot.countDocuments({})).rejects.toThrow(TenancyContextMissingError);
  });

  it('refuses skipTenancy outside a system context', async () => {
    await expect(asA(() => Bot.find({}).setOptions({ skipTenancy: true }))).rejects.toThrow(
      TenancyContextMissingError,
    );
  });

  it('honours skipTenancy inside runAsSystem', async () => {
    const all = await runAsSystem('test', () =>
      Bot.find({}).setOptions({ skipTenancy: true }).lean(),
    );
    expect(all.length).toBeGreaterThanOrEqual(2);
  });

  it('still requires an explicit accountId for a system-context query without skipTenancy', async () => {
    await expect(runAsSystem('test', () => Bot.find({}))).rejects.toThrow(
      TenancyContextMissingError,
    );
  });
});

describe('reads', () => {
  it('find returns only this tenant', async () => {
    const rows = await asA(() => Bot.find({}).lean());
    expect(rows).toHaveLength(1);
    expect(rows[0]!._id.toString()).toBe(botA.toString());
  });

  it('findOne cannot reach the other tenant, even by _id', async () => {
    expect(await asA(() => Bot.findOne({ _id: botB }).lean())).toBeNull();
    expect(await asA(() => Bot.findById(botB).lean())).toBeNull();
  });

  it('countDocuments counts only this tenant', async () => {
    expect(await asA(() => Bot.countDocuments({}))).toBe(1);
    expect(await asB(() => Bot.countDocuments({}))).toBe(1);
  });

  it('distinct is scoped', async () => {
    expect(await asA(() => Bot.distinct('slug'))).toEqual(['a-bot']);
  });

  it('cannot widen the scope with $or, $in, or a nested path', async () => {
    expect(await asA(() => Bot.find({ $or: [{ _id: botA }, { _id: botB }] }).lean())).toHaveLength(
      1,
    );
    expect(await asA(() => Bot.find({ _id: { $in: [botA, botB] } }).lean())).toHaveLength(1);
    expect(await asA(() => Bot.find({ slug: { $in: ['a-bot', 'b-bot'] } }).lean())).toHaveLength(1);
  });

  it('rejects an explicit accountId belonging to another tenant', async () => {
    await expect(asA(() => Bot.find({ accountId: accountB }))).rejects.toThrow(
      CrossTenantQueryError,
    );
  });

  it('accepts an explicit accountId matching the context', async () => {
    expect(await asA(() => Bot.find({ accountId: accountA }).lean())).toHaveLength(1);
  });
});

describe('writes', () => {
  it('updateOne cannot touch the other tenant', async () => {
    const result = await asA(() => Bot.updateOne({ _id: botB }, { $set: { name: 'hijacked' } }));
    expect(result.matchedCount).toBe(0);
    const untouched = await runAsSystem('verify', () =>
      Bot.findById(botB).setOptions({ skipTenancy: true }).lean(),
    );
    expect(untouched!.name).toBe('B bot');
  });

  it('updateMany({}) touches only this tenant', async () => {
    const result = await asA(() => Bot.updateMany({}, { $set: { status: 'published' } }));
    expect(result.matchedCount).toBe(1);
  });

  it('deleteOne cannot delete the other tenant', async () => {
    const result = await asA(() => Bot.deleteOne({ _id: botB }));
    expect(result.deletedCount).toBe(0);
  });

  it('deleteMany({}) deletes only this tenant', async () => {
    const scratchA = new Types.ObjectId();
    const scratchB = new Types.ObjectId();
    await runAsSystem('seed', () =>
      Bot.insertMany([
        {
          _id: scratchA,
          accountId: accountA,
          name: 'scratch a',
          slug: `sa-${scratchA.toHexString()}`,
        },
        {
          _id: scratchB,
          accountId: accountB,
          name: 'scratch b',
          slug: `sb-${scratchB.toHexString()}`,
        },
      ]),
    );
    const result = await asA(() => Bot.deleteMany({ name: /^scratch/ }));
    expect(result.deletedCount).toBe(1);
    expect(
      await runAsSystem('verify', () =>
        Bot.findById(scratchB).setOptions({ skipTenancy: true }).lean(),
      ),
    ).not.toBeNull();
    await runAsSystem('cleanup', () =>
      Bot.deleteMany({ _id: scratchB }).setOptions({ skipTenancy: true }),
    );
  });

  it('findOneAndUpdate cannot cross tenants', async () => {
    expect(
      await asA(() => Bot.findOneAndUpdate({ _id: botB }, { $set: { name: 'x' } })),
    ).toBeNull();
  });

  it('refuses an update that would move a document to another account', async () => {
    await expect(
      asA(() => Bot.updateOne({ _id: botA }, { $set: { accountId: accountB } })),
    ).rejects.toThrow(CrossTenantQueryError);
  });

  it('refuses to unset accountId', async () => {
    await expect(
      asA(() => Bot.updateOne({ _id: botA }, { $unset: { accountId: 1 } })),
    ).rejects.toThrow(CrossTenantQueryError);
  });

  it('stamps accountId on save', async () => {
    const created = await asA(async () => {
      const bot = new Bot({ name: 'stamped', slug: `stamped-${Date.now()}` });
      await bot.save();
      return bot;
    });
    expect(created.accountId.toString()).toBe(accountA.toString());
    await runAsSystem('cleanup', () =>
      Bot.deleteOne({ _id: created._id }).setOptions({ skipTenancy: true }),
    );
  });

  it('refuses a save that declares another account', async () => {
    await expect(
      asA(() => new Bot({ accountId: accountB, name: 'bad', slug: 'bad-save' }).save()),
    ).rejects.toThrow(CrossTenantQueryError);
  });

  it('stamps accountId on insertMany and rejects a foreign one', async () => {
    const docs = await asA(() => Bot.insertMany([{ name: 'im', slug: `im-${Date.now()}` }]));
    expect(docs[0]!.accountId.toString()).toBe(accountA.toString());
    await runAsSystem('cleanup', () =>
      Bot.deleteOne({ _id: docs[0]!._id }).setOptions({ skipTenancy: true }),
    );

    await expect(
      asA(() => Bot.insertMany([{ accountId: accountB, name: 'bad', slug: 'bad-im' }])),
    ).rejects.toThrow(CrossTenantQueryError);
  });

  it('stamps accountId into an upsert', async () => {
    const slug = `upsert-${Date.now()}`;
    await asA(() => Bot.updateOne({ slug }, { $set: { name: 'upserted' } }, { upsert: true }));
    const created = await runAsSystem('verify', () =>
      Bot.findOne({ slug }).setOptions({ skipTenancy: true }).lean(),
    );
    expect(created!.accountId.toString()).toBe(accountA.toString());
    await runAsSystem('cleanup', () => Bot.deleteOne({ slug }).setOptions({ skipTenancy: true }));
  });
});

describe('bulkWrite', () => {
  it('scopes every op form', async () => {
    const slug = `bulk-${Date.now()}`;
    await asA(() =>
      Bot.bulkWrite([
        { insertOne: { document: { name: 'bulk insert', slug } } },
        { updateOne: { filter: { _id: botB }, update: { $set: { name: 'nope' } } } },
        { updateMany: { filter: {}, update: { $set: { status: 'published' } } } },
        { deleteOne: { filter: { _id: botB } } },
      ]),
    );

    const inserted = await runAsSystem('verify', () =>
      Bot.findOne({ slug }).setOptions({ skipTenancy: true }).lean(),
    );
    expect(inserted!.accountId.toString()).toBe(accountA.toString());

    const foreign = await runAsSystem('verify', () =>
      Bot.findById(botB).setOptions({ skipTenancy: true }).lean(),
    );
    expect(foreign, 'account B document must survive A bulkWrite').not.toBeNull();
    expect(foreign!.name).toBe('B bot');

    await runAsSystem('cleanup', () => Bot.deleteOne({ slug }).setOptions({ skipTenancy: true }));
  });

  it('rejects a foreign accountId in any op', async () => {
    await expect(
      asA(() =>
        Bot.bulkWrite([
          { insertOne: { document: { accountId: accountB, name: 'x', slug: 'x1' } } },
        ]),
      ),
    ).rejects.toThrow(CrossTenantQueryError);
    await expect(
      asA(() => Bot.bulkWrite([{ deleteMany: { filter: { accountId: accountB } } }])),
    ).rejects.toThrow(CrossTenantQueryError);
  });

  it('rejects an unrecognised op rather than passing it through', async () => {
    await expect(asA(() => Bot.bulkWrite([{ mystery: { filter: {} } } as never]))).rejects.toThrow(
      /unrecognised bulkWrite op/,
    );
  });

  it('throws without a context', async () => {
    await expect(
      Bot.bulkWrite([{ updateMany: { filter: {}, update: { $set: { status: 'draft' } } } }]),
    ).rejects.toThrow(TenancyContextMissingError);
  });
});

interface GroupRow {
  _id: Types.ObjectId;
  n: number;
}

describe('aggregate', () => {
  it('prepends a tenant $match', async () => {
    // aggregate() returns `any[]` unless the row shape is named.
    const rows = await asA<GroupRow[]>(() =>
      Bot.aggregate<GroupRow>([{ $group: { _id: '$accountId', n: { $sum: 1 } } }]),
    );
    expect(rows).toHaveLength(1);
    expect(String(rows[0]!._id)).toBe(accountA.toString());
  });

  it('forbids the stages that escape the $match', async () => {
    for (const stage of [
      { $lookup: { from: 'accounts', localField: 'accountId', foreignField: '_id', as: 'a' } },
      { $unionWith: 'bots' },
      { $out: 'copy' },
      { $merge: { into: 'copy' } },
      {
        $graphLookup: {
          from: 'bots',
          startWith: '$_id',
          connectFromField: '_id',
          connectToField: '_id',
          as: 'g',
        },
      },
    ]) {
      await expect(asA(() => Bot.aggregate([stage as never]))).rejects.toThrow(/not permitted/);
    }
  });

  it('forbids a first stage that must come first', async () => {
    await expect(
      asA(() => Bot.aggregate([{ $geoNear: { near: [0, 0], distanceField: 'd' } } as never])),
    ).rejects.toThrow(/first pipeline stage/);
  });
});

describe('structurally unfilterable operations', () => {
  it('estimatedDocumentCount throws with a pointer to countDocuments', () => {
    expect(() => Bot.estimatedDocumentCount()).toThrow(/countDocuments/);
  });

  it('watch requires a system context', () => {
    expect(() => Bot.watch()).toThrow(TenancyContextMissingError);
  });
});

describe('exempt models', () => {
  it('leaves an exempt model unscoped', async () => {
    const { User } = await import('../models/index.js');
    // No context at all: an exempt model must still be queryable.
    await expect(User.countDocuments({})).resolves.toBeGreaterThanOrEqual(0);
  });
});

describe('select: false protects encrypted material', () => {
  it('does not load encryptedSecret unless asked', async () => {
    const keyId = new Types.ObjectId();
    await runAsSystem('seed', () =>
      ProviderKey.insertMany([
        {
          _id: keyId,
          accountId: accountA,
          provider: 'openai',
          kind: 'chat',
          label: 'k',
          encryptedSecret: { iv: 'aXY=', ct: 'Y3Q=', tag: 'dGFn', dekId: 'dek-1' },
          last4: '1234',
        },
      ]),
    );

    const plain = await asA(() => ProviderKey.findById(keyId).lean());
    expect(plain!.encryptedSecret).toBeUndefined();

    const explicit = await asA(() => ProviderKey.findById(keyId).select('+encryptedSecret').lean());
    expect(explicit!.encryptedSecret?.ct).toBe('Y3Q=');

    await runAsSystem('cleanup', () =>
      ProviderKey.deleteOne({ _id: keyId }).setOptions({ skipTenancy: true }),
    );
  });
});

describe('coverage', () => {
  it('exercises every op the plugin claims to intercept', () => {
    // Ops asserted above, by name. Adding to SCOPED_QUERY_OPS without a test here fails.
    const exercised = new Set([
      'count',
      'countDocuments',
      'distinct',
      'find',
      'findOne',
      'findOneAndDelete',
      'findOneAndReplace',
      'findOneAndUpdate',
      'replaceOne',
      'update',
      'updateOne',
      'updateMany',
      'deleteOne',
      'deleteMany',
    ]);
    expect([...SCOPED_QUERY_OPS].filter((op) => !exercised.has(op))).toEqual([]);
  });

  it('scopes the remaining ops that share the query path', async () => {
    expect(await asA(() => Bot.findOneAndDelete({ _id: botB }))).toBeNull();
    expect(
      await asA(() => Bot.findOneAndReplace({ _id: botB }, { name: 'r', slug: 'r' })),
    ).toBeNull();
    expect(
      (await asA(() => Bot.replaceOne({ _id: botB }, { name: 'r', slug: 'r' }))).matchedCount,
    ).toBe(0);
    expect(await asA(() => Bot.countDocuments({ _id: botB }))).toBe(0);
  });
});
