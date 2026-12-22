/**
 * docs/03-architecture-deploy.md § Migrations ("index creation in migrations, not at
 * model load") and docs/04 § Invariants (transactions). Wave 0 of the E1 test order.
 */
import { Types } from 'mongoose';
import { afterAll, describe, expect, it } from 'vitest';

import { connect, isConnected, mongoose } from './connect';
import { runAsSystem } from './context';
import { Account, User } from './models/index';

describe('connection', () => {
  it('is connected to the replica set', async () => {
    await connect();
    expect(isConnected()).toBe(true);
    const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
    // Local dev names its set `rs0`; Atlas names its own. Either way it must be a set.
    expect(typeof hello['setName']).toBe('string');
    expect(hello['isWritablePrimary']).toBe(true);
  });

  it('never auto-creates indexes, in any environment', () => {
    expect(mongoose.get('autoIndex')).toBe(false);
    expect(mongoose.get('autoCreate')).toBe(false);
    for (const name of Object.keys(mongoose.models)) {
      const schema = mongoose.models[name]!.schema;
      expect(schema.get('autoIndex'), `${name} must not auto-create indexes`).not.toBe(true);
    }
  });

  it('supports a multi-document transaction, which signup depends on', async () => {
    await connect();
    const session = await mongoose.startSession();
    const userId = new Types.ObjectId();
    const accountId = new Types.ObjectId();

    // An account is created before any tenant scope exists, which is exactly what
    // runAsSystem() is for. The plugin still demands an explicit accountId there.
    await runAsSystem('test: transaction smoke', async () => {
      await session.withTransaction(async () => {
        await User.create([{ _id: userId, email: `tx-${userId.toHexString()}@example.test` }], {
          session,
        });
        await Account.create(
          [
            {
              _id: accountId,
              accountId,
              name: 'Tx',
              slug: `tx-${accountId.toHexString()}`,
              ownerUserId: userId,
            },
          ],
          { session },
        );
      });
    });
    await session.endSession();

    expect(await User.findById(userId).lean()).not.toBeNull();
  });

  it('rolls a transaction back when it aborts, so signup is all-or-nothing', async () => {
    await connect();
    const session = await mongoose.startSession();
    const userId = new Types.ObjectId();

    await expect(
      session.withTransaction(async () => {
        await User.create([{ _id: userId, email: `abort-${userId.toHexString()}@example.test` }], {
          session,
        });
        throw new Error('deliberate abort');
      }),
    ).rejects.toThrow('deliberate abort');
    await session.endSession();

    expect(await User.findById(userId).lean()).toBeNull();
  });
});

afterAll(async () => {
  await User.deleteMany({ email: /@example\.test$/ });
});
