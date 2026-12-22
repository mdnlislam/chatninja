/**
 * GET · PATCH · DELETE /api/v1/bots/:id
 *
 * Every one answers 404 for another account's id, because the tenancy plugin removes the
 * document from the query rather than the handler comparing owners. This is the route the
 * S2 suite fuzzes hardest: path param, query param and body field are each tried with
 * account B's id while authenticated as account A.
 *
 * PATCH is the whole Behavior / Embed / Handoff / Settings surface of docs/09 § Bots. Two
 * writes here are not plain field copies and are handled explicitly below: a provider key
 * id (which must be proved to belong to this account) and the Slack webhook (a credential,
 * so it is encrypted and never echoed back).
 */
import { audit, deleteByFilter, encryptField } from '@chatninja/core';
import { hasFeature } from '@chatninja/core/entitlements';
import {
  Account,
  Bot,
  Chunk,
  Conversation,
  CrawledDocument,
  Lead,
  Message,
  Source,
} from '@chatninja/db';
import { ConflictError, ForbiddenError, NotFoundError } from '@chatninja/shared';

import { withApi } from '@/lib/api/handler';
import { json, noContent } from '@/lib/api/problem';
import { assertKeyUsable, requireBot } from '@/lib/bots/queries';
import { botParamsSchema, updateBotSchema } from '@/lib/bots/schemas';
import { serializeBot } from '@/lib/bots/serialize';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = withApi(
  { permission: 'bot:read', paramsSchema: botParamsSchema },
  async (ctx) => {
    return json({ bot: serializeBot(await requireBot(ctx.params.id)) });
  },
);

/** The fields that are a straight copy from body to document. */
const PLAIN_FIELDS = [
  'name',
  'status',
  'provider',
  'model',
  'embeddingModel',
  'temperature',
  'template',
  'systemPrompt',
  'persona',
  'strictness',
  'fallbackText',
  'guardrails',
  'aiEnabled',
  'welcome',
  'suggested',
  'language',
  'theme',
  'allowedOrigins',
  'cache',
  'rateLimit',
] as const;

export const PATCH = withApi(
  { permission: 'bot:write', paramsSchema: botParamsSchema, bodySchema: updateBotSchema },
  async (ctx) => {
    const before = await requireBot(ctx.params.id);
    const body = ctx.body;
    const updates: Record<string, unknown> = {};

    for (const field of PLAIN_FIELDS) {
      if (body[field] !== undefined) updates[field] = body[field];
    }

    /*
     * `slug` moves the bot's public identity, so it repeats the create route's scoped
     * collision check. `accountId` is never updatable from a body at all.
     */
    if (body.slug !== undefined && body.slug !== before.slug) {
      const clash = await Bot.findOne({ slug: body.slug, _id: { $ne: before._id } }).lean();
      if (clash) throw new ConflictError('You already have a bot with that slug');
      updates['slug'] = body.slug;
    }

    if (body.chatKeyId !== undefined) {
      await assertKeyUsable(body.chatKeyId, 'chat');
      updates['chatKeyId'] = body.chatKeyId;
    }
    if (body.embeddingKeyId !== undefined) {
      await assertKeyUsable(body.embeddingKeyId, 'embedding');
      updates['embeddingKeyId'] = body.embeddingKeyId;
    }

    /*
     * CLAUDE.md rule 2 forbids metering by branding, so hiding the badge is gated by the
     * `badge_removal` FEATURE — a plan property — and never by usage. A plan without it
     * simply cannot set the flag; the bot itself is never degraded either way.
     */
    if (body.badgeVisible !== undefined) {
      const account = await Account.findById(ctx.session.accountId).lean();
      if (!account) throw new NotFoundError();
      if (body.badgeVisible === false && !hasFeature(account, 'badge_removal')) {
        throw new ForbiddenError('Removing the badge needs the Pro plan or above');
      }
      updates['badgeVisible'] = body.badgeVisible;
    }

    if (body.handoff !== undefined) {
      // `slackEnabled` is derived from the webhook, never accepted from the body.
      updates['handoff.triggers'] = body.handoff.triggers;
      updates['handoff.emails'] = body.handoff.emails;
      updates['handoff.contactFormEnabled'] = body.handoff.contactFormEnabled;
      updates['handoff.replyPromise'] = body.handoff.replyPromise;
      if (body.handoff.unanswered !== undefined) {
        updates['handoff.unanswered'] = body.handoff.unanswered;
      }
    }

    if (body.slackWebhookUrl !== undefined) {
      if (body.slackWebhookUrl === '') {
        updates['slackWebhookSecret'] = null;
        updates['handoff.slackEnabled'] = false;
      } else {
        updates['slackWebhookSecret'] = await encryptField(
          'bots',
          'slackWebhookSecret',
          body.slackWebhookUrl,
        );
        updates['handoff.slackEnabled'] = true;
      }
    }

    const after = await Bot.findOneAndUpdate({ _id: before._id }, { $set: updates }).setOptions({
      returnDocument: 'after',
      lean: true,
    });
    if (!after) throw new NotFoundError();

    /*
     * The audit trail records WHICH fields changed, not their contents: a system prompt is
     * 20 KB and the Slack webhook is a credential, and neither belongs in a log that is
     * kept for two years (docs/04 § auditLog).
     */
    await audit({
      entity: 'bot',
      entityId: before._id.toHexString(),
      action: 'bot.updated',
      before: { name: before.name, status: before.status, slug: before.slug },
      after: {
        name: after.name,
        status: after.status,
        slug: after.slug,
        fields: Object.keys(updates).sort(),
      },
    });

    return json({ bot: serializeBot(after) });
  },
);

export const DELETE = withApi(
  { permission: 'bot:delete', paramsSchema: botParamsSchema },
  async (ctx) => {
    const bot = await requireBot(ctx.params.id);

    /*
     * Deleting a bot must not leave its knowledge behind. Mongo rows go through the scoped
     * models; the Qdrant points have no tenancy plugin, so they are removed by the same
     * `botId` filter docs/04 § Qdrant specifies for bot deletion. Vectors first: a crash
     * between the two leaves orphan Mongo rows (visible, repairable) rather than orphan
     * vectors (invisible, and still retrievable by a re-created bot with the same id).
     */
    await deleteByFilter({ botId: bot._id.toHexString(), accountId: ctx.session.accountId });

    await Promise.all([
      Chunk.deleteMany({ botId: bot._id }),
      CrawledDocument.deleteMany({ botId: bot._id }),
      Source.deleteMany({ botId: bot._id }),
      Message.deleteMany({ botId: bot._id }),
      Conversation.deleteMany({ botId: bot._id }),
      Lead.deleteMany({ botId: bot._id }),
    ]);

    const deleted = await Bot.findOneAndDelete({ _id: bot._id });
    if (!deleted) throw new NotFoundError();

    await audit({
      entity: 'bot',
      entityId: bot._id.toHexString(),
      action: 'bot.deleted',
      before: { name: deleted.name, slug: deleted.slug, status: deleted.status },
    });

    return noContent();
  },
);
