/**
 * Bot lookups shared by the bots routes and everything nested under them.
 *
 * Every one goes through the scoped model, so another account's bot id is a 404 before the
 * handler sees it.
 */
import { Bot } from '@chatninja/db';
import { NotFoundError } from '@chatninja/shared';
import { Types } from 'mongoose';

import type { BotRecord } from '@/lib/bots/serialize';

export async function requireBot(id: string): Promise<BotRecord> {
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError();
  const bot = await Bot.findById(id).lean();
  if (!bot) throw new NotFoundError();
  return bot;
}
