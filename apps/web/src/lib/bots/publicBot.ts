/**
 * The single door every visitor-facing route goes through.
 *
 * A widget request arrives with no session, so there is no tenant scope: the bot id in the
 * body IS the claim, and it has to be turned into a scope before any scoped model is
 * touched. That is a three-step move and doing it inline in each route is how one of them
 * eventually skips a step, so it lives here once:
 *
 *   1. resolve the bot unscoped, declaring the cross-tenant read with `runAsSystem`;
 *   2. check the request's Origin against the bot's allow-list (docs/08 acceptance W5) —
 *      403, with no detail a visitor could read;
 *   3. run the handler inside `runWithTenant` on the BOT's account, never the caller's.
 *
 * Centralizing it is also what keeps the S1 layer-4 snapshot of `runWithTenant` callers
 * short: one entry for every widget route there will ever be, instead of one per route.
 */
import { Bot, runAsSystem, runWithTenant } from '@chatninja/db';
import { ForbiddenError, NotFoundError } from '@chatninja/shared';
import { Types } from 'mongoose';

import { originAllowed } from '@/lib/bots/origins';
import type { BotRecord } from '@/lib/bots/serialize';

export interface PublicBotScope {
  bot: BotRecord;
  accountId: string;
}

export async function withPublicBot<T>(
  options: { botId: string; request: Request; requestId?: string; reason: string },
  handler: (scope: PublicBotScope) => Promise<T>,
): Promise<T> {
  if (!Types.ObjectId.isValid(options.botId)) throw new NotFoundError();

  const bot = await runAsSystem(options.reason, () =>
    Bot.findById(options.botId).setOptions({ skipTenancy: true }).lean(),
  );
  if (!bot) throw new NotFoundError();

  /*
   * W5: "Origin not in allow-list → 403 and widget shows nothing (no error text to
   * visitors)". The message is generic on purpose — an attacker probing origins learns
   * only that they are not on the list, never what is.
   */
  if (!originAllowed(bot.allowedOrigins ?? [], options.request.headers.get('origin'))) {
    throw new ForbiddenError('Not allowed');
  }

  const accountId = bot.accountId.toHexString();
  return runWithTenant(
    { accountId, ...(options.requestId ? { requestId: options.requestId } : {}) },
    () => handler({ bot: bot, accountId }),
  );
}
