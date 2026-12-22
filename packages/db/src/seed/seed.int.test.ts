/**
 * docs/18-testing-qa.md § Layers 3. Wave 2 of the E1 test order.
 * A seed that is not idempotent breaks `pnpm dev:reset` and the CI integration job.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { runAsSystem } from '../context';
import { Account, Bot, Membership, User } from '../models/index';

import { seed } from './index';

const counts = () =>
  runAsSystem('test: count seeded rows', async () => ({
    accounts: await Account.countDocuments({}).setOptions({ skipTenancy: true }),
    users: await User.countDocuments({ email: /@example\.test$/ }),
    memberships: await Membership.countDocuments({}).setOptions({ skipTenancy: true }),
    bots: await Bot.countDocuments({}).setOptions({ skipTenancy: true }),
  }));

beforeAll(async () => {
  await runAsSystem('test: clear before seeding', async () => {
    await Promise.all([
      Account.deleteMany({}).setOptions({ skipTenancy: true }),
      User.deleteMany({}),
      Membership.deleteMany({}).setOptions({ skipTenancy: true }),
      Bot.deleteMany({}).setOptions({ skipTenancy: true }),
    ]);
  });
});

describe('seed', () => {
  it('creates the test preset', async () => {
    await seed('test');
    const after = await counts();
    expect(after.accounts).toBe(2);
    expect(after.memberships).toBe(4);
    expect(after.bots).toBe(2);
  });

  it('is idempotent', async () => {
    const before = await counts();
    await seed('test');
    await seed('test');
    expect(await counts()).toEqual(before);
  });

  it('seeds two mutually invisible tenants, so dev shows cross-tenant bugs too', async () => {
    await seed('test');
    const [a, b] = await runAsSystem('test', () =>
      Account.find({ slug: { $in: ['test-a', 'test-b'] } })
        .sort({ slug: 1 })
        .setOptions({ skipTenancy: true })
        .lean(),
    );
    expect(a!._id.toString()).not.toBe(b!._id.toString());
    expect(a!.accountId.toString()).toBe(a!._id.toString());
  });

  it('gives every role in the matrix a seeded member', async () => {
    await seed('test');
    const roles = await runAsSystem('test', () =>
      Membership.distinct('role').setOptions({ skipTenancy: true }),
    );
    expect([...roles].sort()).toEqual(['agent', 'client_viewer', 'owner']);
  });

  it('materializes tier limits and features on the account', async () => {
    await seed('test');
    const account = await runAsSystem('test', () =>
      Account.findOne({ slug: 'test-a' }).setOptions({ skipTenancy: true }).lean(),
    );
    expect(account!.tier).toBe('pro');
    expect(account!.limits.bots).toBe(10);
    // docs/01 § Tiers: badge removal from Pro up.
    // `.lean()` returns a plain object, so the Map path is a plain key here.
    expect((account!.features as unknown as Record<string, boolean>)['badge_removal']).toBe(true);
  });
});
