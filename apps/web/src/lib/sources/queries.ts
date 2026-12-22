/**
 * Every database read the sources API makes, in one place.
 *
 * All of it runs inside the tenant scope withApi() opened, so none of these filters mentions
 * accountId — the plugin in packages/db injects it, and a source belonging to another
 * account is simply absent from the result. That is why the handlers can answer 404 without
 * ever comparing owners, which is the rule docs/16 § Abuse controls sets: never confirm an
 * id to a caller who does not own it.
 *
 * The `botId` filter is the second half of that. A source is addressed under the bot it
 * belongs to, so a valid source id from a *different bot of the same account* must not
 * resolve through another bot's path either.
 */
import { Account, Bot, requireAccountId, Source } from '@chatninja/db';
import { NotFoundError, type AccountLimits } from '@chatninja/shared';
import { Types } from 'mongoose';

import { sumUsage, type FairUseUsage } from '@/lib/sources/fairUse';
import type { ProgressSnapshot } from '@/lib/sources/progress';
import type { SourceRecord } from '@/lib/sources/serialize';

/**
 * A syntactically invalid id is a 404, not a 500 from the ObjectId cast — and not a 400
 * either, which would tell a prober that the id shape was the only thing wrong.
 */
export function toObjectId(value: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(value)) throw new NotFoundError();
  return new Types.ObjectId(value);
}

/** Resolves the bot in the path, or 404s. Every route in this tree starts here. */
export async function requireBotId(id: string): Promise<Types.ObjectId> {
  const botId = toObjectId(id);
  const bot = await Bot.findById(botId).select('_id').lean();
  if (!bot) throw new NotFoundError();
  return botId;
}

export async function listSources(botId: Types.ObjectId): Promise<SourceRecord[]> {
  return Source.find({ botId }).sort({ createdAt: -1 }).lean();
}

export async function findSource(
  botId: Types.ObjectId,
  sourceId: string,
): Promise<SourceRecord | null> {
  return Source.findOne({ _id: toObjectId(sourceId), botId }).lean();
}

/**
 * The bot's current fair-use consumption.
 *
 * `exclude` is for a re-sync: the source being re-ingested is about to replace its own
 * documents, so counting its existing pages would charge the bot twice for the same content
 * and park a perfectly legal re-sync at `paused`.
 */
export async function botUsage(
  botId: Types.ObjectId,
  exclude?: Types.ObjectId,
): Promise<FairUseUsage> {
  const filter = exclude ? { botId, _id: { $ne: exclude } } : { botId };
  const rows = await Source.find(filter).select('pages characters').lean();
  return sumUsage(rows);
}

/** One poll of the SSE stream. Projected down to the fields the progress UI renders. */
export async function readProgressSnapshot(
  botId: Types.ObjectId,
  sourceId: Types.ObjectId,
): Promise<ProgressSnapshot | null> {
  const source = await Source.findOne({ _id: sourceId, botId })
    .select('status pages pagesTotal characters chunks error updatedAt')
    .lean();
  if (!source) return null;

  return {
    status: source.status,
    pages: source.pages,
    pagesTotal: source.pagesTotal,
    characters: source.characters,
    chunks: source.chunks,
    error: source.error ?? null,
    updatedAt: source.updatedAt?.toISOString() ?? null,
  };
}

/**
 * The tier limits the fair-use meter is measured against. Read from the account rather than
 * recomputed from TIER_LIMITS, because docs/11 § Feature flags materialises limits onto the
 * account — a manual grant or a grandfathered plan lives there and nowhere else.
 */
export async function accountLimits(): Promise<AccountLimits> {
  const account = await Account.findById(requireAccountId('fair-use limits'))
    .select('limits')
    .lean();
  if (!account) throw new NotFoundError();
  return account.limits;
}
