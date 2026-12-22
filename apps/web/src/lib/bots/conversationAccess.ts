import { Conversation } from '@chatninja/db';
import type { ConversationDocument } from '@chatninja/db/models';
import { NotFoundError } from '@chatninja/shared';
import { Types } from 'mongoose';

import { requireBot } from '@/lib/bots/queries';
import type { BotRecord } from '@/lib/bots/serialize';

/**
 * Resolves a conversation under the bot in the path. Filtering by the bot's id as well as its
 * own means a conversation of another bot IN THE SAME ACCOUNT does not open here either; the
 * tenancy plugin would not catch that one, because it is not a cross-tenant read.
 */
export async function requireConversation(params: {
  id: string;
  conversationId: string;
}): Promise<{ bot: BotRecord; conversation: ConversationDocument & { _id: Types.ObjectId } }> {
  const bot = await requireBot(params.id);
  if (!Types.ObjectId.isValid(params.conversationId)) throw new NotFoundError();
  const conversation = await Conversation.findOne({
    _id: new Types.ObjectId(params.conversationId),
    botId: bot._id,
  }).lean();
  if (!conversation) throw new NotFoundError();
  return { bot, conversation };
}
