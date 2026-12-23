/**
 * GET /api/v1/bots — list · POST /api/v1/bots — create.
 *
 * `(accountId, slug)` is the only compound-unique-per-tenant key in the product, and that
 * shape is the classic cross-tenant leak — a handler resolving a slug collision by querying
 * slug alone would find another account's bot. The POST below deliberately does NOT do
 * that: the uniqueness check runs through the scoped model, and the unique index is
 * per-account, so a slug taken by another tenant is simply available here.
 */
import { audit } from '@chatninja/core';
import { canCreateBot } from '@chatninja/core/entitlements';
import { Account, Bot } from '@chatninja/db';
import { ConflictError, FeatureNotAvailableError, NotFoundError } from '@chatninja/shared';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { createBotSchema } from '@/lib/bots/schemas';
import { serializeBot, type BotRecord } from '@/lib/bots/serialize';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = withApi({ permission: 'bot:read' }, async () => {
  const bots = await Bot.find({}).sort({ createdAt: -1 }).lean();

  return json({ bots: (bots as BotRecord[]).map(serializeBot) });
});

export const POST = withApi(
  { permission: 'bot:write', bodySchema: createBotSchema },
  async (ctx) => {
    const account = await Account.findById(ctx.session.accountId).lean();
    if (!account) throw new NotFoundError();

    // docs/11 acceptance L2: bot count is the one hard gate; content limits stay soft.
    const currentCount = await Bot.countDocuments({});
    if (!canCreateBot(account, currentCount)) {
      throw new FeatureNotAvailableError(`more than ${account.limits.bots} bots`);
    }

    // Scoped lookup: another account's identical slug is invisible, and must be.
    const clash = await Bot.findOne({ slug: ctx.body.slug }).lean();
    if (clash) throw new ConflictError('You already have a bot with that slug');

    const [created] = await Bot.create([
      {
        name: ctx.body.name,
        slug: ctx.body.slug,
        // Live as soon as it exists: people answer, so there is nothing to train first.
        status: ctx.body.status ?? 'published',
      },
    ]);

    const bot = created!.toObject() as BotRecord;

    await audit({
      entity: 'bot',
      entityId: bot._id.toHexString(),
      action: 'bot.created',
      after: { name: bot.name, slug: bot.slug, status: bot.status },
    });

    return json({ bot: serializeBot(bot) }, { status: 201 });
  },
);
