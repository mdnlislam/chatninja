/**
 * One visitor message: finds or opens the visitor's conversation and stores the message for the
 * team, who answer it from the inbox.
 */
import { Bot, Conversation } from '@chatninja/db';
import { NotFoundError } from '@chatninja/shared';

import { appendVisitorMessage } from './messages';

export interface VisitorMessageInput {
  botId: string;
  sid: string;
  message: string;
  attachmentIds?: string[];
  clientMsgId?: string | null;
  pageUrl?: string | null;
  channel?: 'widget' | 'hosted' | 'api';
}

export async function receiveVisitorMessage(
  input: VisitorMessageInput,
): Promise<{ messageId: string; seq: number }> {
  const bot = await Bot.findById(input.botId).lean();
  if (!bot) throw new NotFoundError();

  const existing = () => Conversation.findOne({ botId: bot._id, visitorSid: input.sid });
  let conversation = await existing();
  if (!conversation) {
    try {
      const [created] = await Conversation.create([
        {
          botId: bot._id,
          channel: input.channel ?? 'api',
          visitorSid: input.sid,
          pageUrl: input.pageUrl ?? null,
          lastMessageAt: new Date(),
        },
      ]);
      conversation = created ?? null;
    } catch (error) {
      // Two first messages racing: the unique index let one conversation through; use that one.
      conversation = await existing();
      if (!conversation) throw error;
    }
  }
  if (!conversation) throw new Error('could not open a conversation');

  const stored = await appendVisitorMessage({
    bot,
    conversationId: conversation._id,
    visitorSid: input.sid,
    content: input.message,
    attachmentIds: input.attachmentIds ?? [],
    clientMsgId: input.clientMsgId ?? null,
  });
  return { messageId: stored.id, seq: stored.seq };
}
