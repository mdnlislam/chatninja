/** One account with one published bot, for suites that need nothing more. */
import { randomUUID } from 'node:crypto';

import { Account, Bot, runAsSystem } from '@chatninja/db';
import { TIER_LIMITS } from '@chatninja/shared';
import { Types } from 'mongoose';

export interface TestTenant {
  accountId: string;
  botId: string;
}

export async function seedTenant(): Promise<TestTenant> {
  const accountId = new Types.ObjectId();
  const botId = new Types.ObjectId();
  const slug = `t-${randomUUID().slice(0, 8)}`;

  await runAsSystem('test: seed tenant', async () => {
    await Account.create([
      {
        _id: accountId,
        accountId,
        name: 'Test',
        slug,
        ownerUserId: new Types.ObjectId(),
        tier: 'pro',
        limits: TIER_LIMITS.pro,
      },
    ]);
    await Bot.create([
      { _id: botId, accountId, name: 'Test bot', slug: `bot-${slug}`, status: 'published' },
    ]);
  });
  return { accountId: accountId.toHexString(), botId: botId.toHexString() };
}
