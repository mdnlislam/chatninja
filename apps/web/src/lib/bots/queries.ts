/**
 * Bot lookups shared by the bots routes and everything nested under them.
 *
 * Every one goes through the scoped model, so another account's bot id is a 404 before the
 * handler sees it — the same property the sources routes rely on (`requireBotId`).
 */
import { Bot, ProviderKey } from '@chatninja/db';
import { NotFoundError, ValidationError } from '@chatninja/shared';
import { Types } from 'mongoose';

import type { BotRecord } from '@/lib/bots/serialize';

export async function requireBot(id: string): Promise<BotRecord> {
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError();
  const bot = await Bot.findById(id).lean();
  if (!bot) throw new NotFoundError();
  return bot;
}

/**
 * Resolves a key id the caller asked to attach to a bot.
 *
 * The lookup is scoped, so a key belonging to another account is simply not found — which
 * is the cross-tenant write this check exists to stop. Without it a caller could point
 * their own bot at a victim's key id and spend the victim's provider quota; the read would
 * still be scoped, but the *write* would not be.
 */
export async function assertKeyUsable(
  keyId: string | null,
  kind: 'chat' | 'embedding',
): Promise<void> {
  if (keyId === null) return;
  if (!Types.ObjectId.isValid(keyId)) throw new ValidationError('Not a key id');

  const key = await ProviderKey.findById(keyId).select('provider kind').lean();
  if (!key) throw new ValidationError('That AI key does not exist');
  if (key.kind !== kind) {
    throw new ValidationError(`That key is a ${key.kind} key, not a ${kind} key`);
  }
}
