/**
 * Regression tests for cross-tenant holes found by an adversarial review of the plugin.
 *
 * Every case here PASSED the original suite and still moved or exposed another tenant's data.
 * The common shape is worth naming: the filter was correctly scoped in all of them, so nothing
 * read across tenants — the attack was *pushing* a row the caller owns INTO another account,
 * where it becomes visible to that tenant on their next request. The original tests all asked
 * "can A read B?", and none asked "can A write into B?".
 */
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  CrossTenantQueryError,
  runAsSystem,
  runWithTenant,
  TenancyContextMissingError,
} from '../context';
import { Bot } from '../models/index';

const accountA = new Types.ObjectId();
const accountB = new Types.ObjectId();
let botA: Types.ObjectId;

const asA = <T>(fn: () => PromiseLike<T>): Promise<T> =>
  Promise.resolve(runWithTenant({ accountId: accountA.toHexString(), role: 'owner' }, fn));

const readAsSystem = (id: Types.ObjectId) =>
  runAsSystem('test: verify', () => Bot.findById(id).setOptions({ skipTenancy: true }).lean());

beforeEach(async () => {
  await runAsSystem('test: seed', async () => {
    await Bot.deleteMany({}).setOptions({ skipTenancy: true });
    const now = new Date();
    const [a] = await Bot.insertMany([
      {
        accountId: accountA,
        name: 'A bot',
        slug: `a-${Date.now()}`,
        status: 'draft',
        createdAt: now,
        updatedAt: now,
      },
      {
        accountId: accountB,
        name: 'B bot',
        slug: `b-${Date.now()}`,
        status: 'draft',
        createdAt: now,
        updatedAt: now,
      },
    ]);
    botA = a!._id;
  });
});

describe('finding 1: a forbidden stage nested inside $facet', () => {
  it('rejects $lookup inside a $facet sub-pipeline', async () => {
    // The outer stream is scoped by the $match this plugin prepends, but a $lookup inside
    // $facet reads the foreign collection without passing through any plugin at all.
    await expect(
      asA(() =>
        Bot.aggregate([
          {
            $facet: {
              all: [
                {
                  $lookup: {
                    from: 'accounts',
                    localField: 'accountId',
                    foreignField: '_id',
                    as: 'a',
                  },
                },
              ],
            },
          },
        ] as never),
      ),
    ).rejects.toThrow(/not permitted/);
  });

  it('rejects $merge inside a $facet sub-pipeline, which is an unscoped WRITE', async () => {
    await expect(
      asA(() => Bot.aggregate([{ $facet: { out: [{ $merge: { into: 'bots' } }] } }] as never)),
    ).rejects.toThrow(/not permitted/);
  });

  it('rejects a forbidden stage inside a $lookup sub-pipeline', async () => {
    await expect(
      asA(() =>
        Bot.aggregate([
          { $lookup: { from: 'bots', as: 'x', pipeline: [{ $unionWith: 'accounts' }] } },
        ] as never),
      ),
    ).rejects.toThrow(/not permitted/);
  });

  it('still allows an ordinary nested pipeline', async () => {
    const rows = await asA(() =>
      Bot.aggregate([{ $facet: { counted: [{ $count: 'n' }] } }] as never),
    );
    expect(rows).toHaveLength(1);
  });
});

describe('finding 2: bulkWrite replaceOne without upsert', () => {
  it('cannot move a row the caller owns into another account', async () => {
    await expect(
      asA(() =>
        Bot.bulkWrite([
          {
            replaceOne: {
              filter: { _id: botA },
              replacement: { accountId: accountB, name: 'planted', slug: 'planted' } as never,
            },
          },
        ]),
      ),
    ).rejects.toThrow(CrossTenantQueryError);

    const untouched = await readAsSystem(botA);
    expect(untouched!.accountId.toString()).toBe(accountA.toString());
  });

  it('stamps the caller account onto a replacement that omits it', async () => {
    await asA(() =>
      Bot.bulkWrite([
        {
          replaceOne: {
            filter: { _id: botA },
            replacement: { name: 'replaced', slug: 'replaced' } as never,
          },
        },
      ]),
    );

    // Without the stamp the row would lose accountId entirely and become invisible to every
    // scoped query — an orphan only a skipTenancy job could still reach.
    const after = await readAsSystem(botA);
    expect(after!.accountId.toString()).toBe(accountA.toString());
    expect(after!.name).toBe('replaced');
  });
});

describe('finding 3: aggregation-pipeline updates', () => {
  it('is refused by Mongoose itself without the opt-in option', async () => {
    // A second layer, not the defence: Mongoose 9 requires `updatePipeline: true` before it
    // will accept an array, and it throws SYNCHRONOUSLY from updateOne() rather than
    // rejecting — hence the thunk. Worth pinning, because that default is what kept this
    // particular path from being exploitable in this codebase today.
    await expect(
      (async () =>
        asA(() => Bot.updateOne({ _id: botA }, [{ $set: { accountId: accountB } }] as never)))(),
    ).rejects.toThrow(/array to query updates/);
  });

  it('refuses a pipeline update that opts in, which can reassign accountId', async () => {
    await expect(
      (async () =>
        asA(() =>
          Bot.updateOne({ _id: botA }, [{ $set: { accountId: accountB } }] as never, {
            updatePipeline: true,
          }),
        ))(),
    ).rejects.toThrow(CrossTenantQueryError);

    const untouched = await readAsSystem(botA);
    expect(untouched!.accountId.toString()).toBe(accountA.toString());
  });

  it('refuses a pipeline update through bulkWrite, where Mongoose does NOT gate it', async () => {
    // bulkWrite passes ops to the driver largely as given, so there is no updatePipeline
    // opt-in standing in the way here. This path was genuinely open.
    await expect(
      asA(() =>
        Bot.bulkWrite([
          { updateOne: { filter: { _id: botA }, update: [{ $set: { accountId: accountB } }] } },
        ] as never),
      ),
    ).rejects.toThrow(CrossTenantQueryError);

    const untouched = await readAsSystem(botA);
    expect(untouched!.accountId.toString()).toBe(accountA.toString());
  });
});

describe('finding 4: $rename onto accountId', () => {
  it('refuses renaming an ordinary field onto accountId', async () => {
    // The two-step attack: stash the victim id in a field nothing inspects, then rename it.
    await asA(() => Bot.updateOne({ _id: botA }, { $set: { name: accountB.toHexString() } }));

    await expect(
      asA(() => Bot.updateOne({ _id: botA }, { $rename: { name: 'accountId' } })),
    ).rejects.toThrow(CrossTenantQueryError);

    const untouched = await readAsSystem(botA);
    expect(untouched!.accountId.toString()).toBe(accountA.toString());
  });

  it('still refuses renaming accountId away', async () => {
    await expect(
      asA(() => Bot.updateOne({ _id: botA }, { $rename: { accountId: 'formerAccount' } })),
    ).rejects.toThrow(CrossTenantQueryError);
  });
});

describe('finding 9: query-level replaceOne', () => {
  it('cannot move a row into another account', async () => {
    await expect(
      asA(() => Bot.replaceOne({ _id: botA }, { accountId: accountB, name: 'x', slug: 'x' })),
    ).rejects.toThrow(CrossTenantQueryError);
  });

  it('stamps the account onto a replacement that omits it, rather than orphaning the row', async () => {
    await asA(() => Bot.replaceOne({ _id: botA }, { name: 'fresh', slug: 'fresh' }));

    const after = await readAsSystem(botA);
    expect(after!.accountId?.toString()).toBe(accountA.toString());
    // And it is still reachable through a scoped query, which is the point.
    expect(await asA(() => Bot.countDocuments({}))).toBe(1);
  });

  it('applies to findOneAndReplace as well', async () => {
    await expect(
      asA(() =>
        Bot.findOneAndReplace({ _id: botA }, { accountId: accountB, name: 'x', slug: 'x' }),
      ),
    ).rejects.toThrow(CrossTenantQueryError);
  });
});

describe('finding 5: the tenant context must not be mutable', () => {
  it('cannot be retargeted at another account mid-request', async () => {
    const { getTenantContext } = await import('../context');

    await asA(async () => {
      const context = getTenantContext()!;
      // One Object.assign in a helper anywhere would otherwise be an IDOR on every collection.
      expect(() => {
        (context as { accountId: string }).accountId = accountB.toHexString();
      }).toThrow();

      expect(getTenantContext()!.accountId).toBe(accountA.toHexString());
      return Promise.resolve();
    });
  });

  it('cannot be escalated to a system context mid-request', async () => {
    const { getTenantContext } = await import('../context');

    await asA(async () => {
      const context = getTenantContext()!;
      expect(() => {
        (context as { system?: boolean }).system = true;
      }).toThrow();

      // And skipTenancy is still refused, which is what the mutation was reaching for.
      await expect(Bot.find({}).setOptions({ skipTenancy: true })).rejects.toThrow(
        TenancyContextMissingError,
      );
    });
  });
});

describe('finding 8: validation can be skipped, so save must guard too', () => {
  it('refuses a system-context save with no accountId even when validation is skipped', async () => {
    const doc = new Bot({ name: 'no account', slug: `na-${Date.now()}` });
    await expect(
      runAsSystem('test', () => doc.save({ validateBeforeSave: false })),
    ).rejects.toThrow(TenancyContextMissingError);
  });

  it('refuses a request-context save that names another account, validation skipped', async () => {
    const doc = new Bot({ accountId: accountB, name: 'x', slug: `x-${Date.now()}` });
    await expect(asA(() => doc.save({ validateBeforeSave: false }))).rejects.toThrow(
      CrossTenantQueryError,
    );
  });
});
