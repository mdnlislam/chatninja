/**
 * GET /api/v1/bots — list · POST /api/v1/bots — create.
 *
 * `(accountId, slug)` is the only compound-unique-per-tenant key in the product, and that
 * shape is the classic cross-tenant leak — a handler resolving a slug collision by querying
 * slug alone would find another account's bot. The POST below deliberately does NOT do
 * that: the uniqueness check runs through the scoped model, and the unique index is
 * per-account, so a slug taken by another tenant is simply available here.
 *
 * E6 (docs/09 § Bots) added the template picker and the key selection the create flow
 * needs; before that a new bot had no way to reach a provider key at all.
 */
import { audit, botTemplate } from '@chatninja/core';
import { canCreateBot } from '@chatninja/core/entitlements';
import { Account, Bot, Source } from '@chatninja/db';
import { ConflictError, FeatureNotAvailableError, NotFoundError } from '@chatninja/shared';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { assertKeyUsable } from '@/lib/bots/queries';
import { createBotSchema } from '@/lib/bots/schemas';
import { serializeBot, type BotRecord } from '@/lib/bots/serialize';

const LIVE_CHAT_WELCOME = 'Hi! How can we help? Send us a message and we will reply here.';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = withApi({ permission: 'bot:read' }, async () => {
  const bots = await Bot.find({}).sort({ createdAt: -1 }).lean();

  /*
   * docs/09 § Bots: the list shows a sources count. One grouped query rather than one per
   * row — a 50-bot agency account would otherwise issue 50 round trips to render a table.
   */
  const counts = await Source.aggregate<{ _id: unknown; count: number }>([
    { $group: { _id: '$botId', count: { $sum: 1 } } },
  ]);
  const sourceCount = new Map(counts.map((row) => [String(row._id), row.count]));

  return json({
    bots: (bots as BotRecord[]).map((bot) => ({
      ...serializeBot(bot),
      sourceCount: sourceCount.get(bot._id.toHexString()) ?? 0,
    })),
  });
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

    await assertKeyUsable(ctx.body.chatKeyId ?? null, 'chat');
    await assertKeyUsable(ctx.body.embeddingKeyId ?? null, 'embedding');

    // A bot with no template is plain live chat: people answer, so nothing about it needs
    // training before it can go live. The AI is off unless `aiEnabled` is patched on.
    // The template seeds the prompt, welcome and suggested questions once. Nothing reads
    // `bot.template` afterwards, so re-picking one later is a plain field overwrite.
    const template = botTemplate(ctx.body.template ?? 'support');

    const [created] = await Bot.create([
      {
        name: ctx.body.name,
        slug: ctx.body.slug,
        status: ctx.body.status ?? (ctx.body.template ? 'draft' : 'published'),
        template: template.id,
        systemPrompt: template.systemPrompt,
        ...(ctx.body.template
          ? { welcome: template.welcome, suggested: template.suggested }
          : { welcome: LIVE_CHAT_WELCOME }),
        ...(ctx.body.provider ? { provider: ctx.body.provider } : {}),
        ...(ctx.body.model ? { model: ctx.body.model } : {}),
        ...(ctx.body.embeddingModel ? { embeddingModel: ctx.body.embeddingModel } : {}),
        ...(ctx.body.chatKeyId ? { chatKeyId: ctx.body.chatKeyId } : {}),
        ...(ctx.body.embeddingKeyId ? { embeddingKeyId: ctx.body.embeddingKeyId } : {}),
      },
    ]);

    const bot = created!.toObject() as BotRecord;

    await audit({
      entity: 'bot',
      entityId: bot._id.toHexString(),
      action: 'bot.created',
      after: { name: bot.name, slug: bot.slug, status: bot.status, template: bot.template },
    });

    return json({ bot: { ...serializeBot(bot), sourceCount: 0 } }, { status: 201 });
  },
);
