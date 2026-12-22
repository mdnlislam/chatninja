/**
 * The negative control for the S2 gate.
 *
 * A fuzz suite that never reaches its fixtures passes for the wrong reason — that is the
 * most common way these suites end up worthless. This file queries the *same* collection
 * and the *same* documents through a model the plugin skipped, and asserts the
 * cross-tenant read is plainly observable there. If this file ever goes green-by-silence
 * (returns one document instead of two), the fixtures are broken and every other tenancy
 * assertion in the suite is meaningless.
 */
import { Schema, Types, type Model } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';

import { mongoose } from '../connect';
import { runAsSystem, runWithTenant } from '../context';
import { Bot } from '../models/index';

const accountA = new Types.ObjectId();
const accountB = new Types.ObjectId();

/**
 * Same collection, same documents, `tenancy: false` — so tenancyPlugin() returns on its
 * first line and this model is genuinely unscoped.
 */
interface UnscopedBot {
  accountId: Types.ObjectId;
  name: string;
  slug: string;
}

const unscopedSchema = new Schema<UnscopedBot>(
  {
    accountId: Schema.Types.ObjectId,
    name: String,
    slug: String,
  },
  { collection: 'bots', tenancy: false },
);
const UnscopedBot: Model<UnscopedBot> =
  (mongoose.models['NegativeControlBot'] as unknown as Model<UnscopedBot> | undefined) ??
  mongoose.model<UnscopedBot>('NegativeControlBot', unscopedSchema);

beforeAll(async () => {
  await runAsSystem('test: seed negative control', async () => {
    await Bot.deleteMany({}).setOptions({ skipTenancy: true });
    await Bot.insertMany([
      { accountId: accountA, name: 'A bot', slug: `nc-a-${accountA.toHexString()}` },
      { accountId: accountB, name: 'B bot', slug: `nc-b-${accountB.toHexString()}` },
    ]);
  });
});

describe('negative control', () => {
  it('sees both tenants without the plugin, proving the fixtures are reachable', async () => {
    const all = await UnscopedBot.find({}).lean();
    expect(all).toHaveLength(2);
    expect(new Set(all.map((d) => String(d.accountId)))).toEqual(
      new Set([accountA.toHexString(), accountB.toHexString()]),
    );
  });

  it('reads account B by _id without the plugin', async () => {
    const b = await UnscopedBot.findOne({ accountId: accountB }).lean();
    expect(b).not.toBeNull();

    // The same document, through the plugin, under account A's context: invisible.
    const throughPlugin = await runWithTenant({ accountId: accountA.toHexString() }, () =>
      Bot.findById(b!._id).lean(),
    );
    expect(throughPlugin).toBeNull();
  });

  it('writes across tenants without the plugin', async () => {
    const result = await UnscopedBot.updateMany({}, { $set: { name: 'rewritten' } });
    expect(result.matchedCount).toBe(2);

    // Through the plugin, the identical updateMany({}) reaches exactly one.
    const scoped = await runWithTenant({ accountId: accountA.toHexString() }, () =>
      Bot.updateMany({}, { $set: { name: 'A bot' } }),
    );
    expect(scoped.matchedCount).toBe(1);
  });
});
