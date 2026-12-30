/**
 * `notify.unanswered` — "a visitor wrote and nobody has replied" (docs/12 § Notifications).
 *
 * The job is created with a delay when the visitor starts waiting. By the time it runs the
 * team may have replied or closed the conversation, so it trusts nothing from the payload: it
 * sends only while `pendingAlertSeq` still names the message it was created for, and only if
 * that message, or a later one, really has no reply after it.
 */
import { scheduleUnansweredAlert } from '@chatninja/core';
import { Account, Bot, Conversation, Lead, Message, User } from '@chatninja/db';
import { DEFAULT_UNANSWERED_MINUTES } from '@chatninja/db/models';
import { attachmentSummary, env } from '@chatninja/shared';
import { Types } from 'mongoose';

import { defineProcessor } from '../../lib/defineProcessor';

import { deliver } from './deliver';

const MAX_MESSAGES = 30;

/** The bot's notification addresses, or the account owner when none are configured. */
async function alertRecipients(configured: string[], accountId: string): Promise<string[]> {
  if (configured.length > 0) return configured;
  const account = await Account.findById(accountId).select('ownerUserId').lean();
  if (!account) return [];
  const owner = await User.findById(account.ownerUserId).select('email').lean();
  return owner ? [owner.email] : [];
}

export const notifyUnansweredProcessor = defineProcessor(
  'notify.unanswered',
  async ({ job, data, log }) => {
    const conversationId = new Types.ObjectId(data.conversationId);
    const conversation = await Conversation.findById(conversationId).lean();
    if (conversation?.pendingAlertSeq !== data.seq) return { skipped: 'answered' };

    const disarm = () =>
      Conversation.updateOne(
        { _id: conversationId, pendingAlertSeq: data.seq },
        { $set: { pendingAlertSeq: null } },
      );

    const bot = await Bot.findById(data.botId).select('+slackWebhookSecret').lean();
    if (!bot || bot.handoff?.unanswered?.enabled === false) {
      await disarm();
      return { skipped: 'disabled' };
    }

    const lastReply = await Message.findOne({ conversationId, from: 'agent' })
      .sort({ seq: -1 })
      .select('seq')
      .lean();
    const waiting = await Message.find({
      conversationId,
      from: 'visitor',
      seq: {
        $gte: Math.max(data.seq, (lastReply?.seq ?? 0) + 1),
        $lte: conversation.seqCounter,
      },
    })
      .sort({ seq: 1 })
      .select('content attachments createdAt')
      .lean();
    const first = waiting[0];
    if (!first) {
      await disarm();
      return { skipped: 'answered' };
    }

    const lead = await Lead.findOne({ conversationId }).sort({ createdAt: -1 }).lean();
    const contact = new Map<string, string>(
      lead ? (lead.fields instanceof Map ? lead.fields : Object.entries(lead.fields)) : [],
    );
    const minutes = Math.max(1, Math.round((Date.now() - first.createdAt.getTime()) / 60_000));
    const waited = `${String(minutes)} minute${minutes === 1 ? '' : 's'}`;
    const link = `${env().APP_URL}/app/bots/${data.botId}/conversations/${data.conversationId}`;
    const subject = `Unanswered message on ${bot.name}`;
    const from = [contact.get('name'), contact.get('email')].filter(Boolean).join(', ');
    const shown = waiting.slice(-MAX_MESSAGES).map((message) =>
      // Messages from before attachments existed have no such field.
      [message.content, attachmentSummary(message.attachments ?? [])].filter(Boolean).join('\n'),
    );
    const intro = `A visitor has been waiting ${waited} for a reply.`;

    let result: { attempted: number; failed: number };
    try {
      result = await deliver({
        bot,
        recipients: await alertRecipients(bot.handoff?.emails ?? [], data.accountId),
        subject,
        emailText: [
          intro,
          '',
          ...(from === '' ? [] : [`From: ${from}`]),
          ...(conversation.pageUrl ? [`Page: ${conversation.pageUrl}`] : []),
          '',
          shown.join('\n\n'),
          '',
          `Reply here: ${link}`,
          '',
          'Replying to this email does not reach the visitor.',
        ].join('\n'),
        slackText: [`*${subject}*`, intro, shown.join('\n'), `<${link}|Reply>`].join('\n\n'),
        log,
      });
    } catch (error) {
      // Out of retries: disarm, or this conversation could never alert again.
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) await disarm();
      throw error;
    }
    if (result.attempted === 0) {
      log.warn({ botId: data.botId }, 'unanswered message with nobody to notify');
    }

    /*
     * A message that arrived while the email was being sent found an alert already armed and
     * so did not arm its own. Clearing blindly would lose it, so the clear is conditional on
     * nothing having been added, and otherwise the alert moves on to that newer message.
     */
    const cleared = await Conversation.updateOne(
      { _id: conversationId, pendingAlertSeq: data.seq, seqCounter: conversation.seqCounter },
      { $set: { pendingAlertSeq: null } },
    );
    if (cleared.modifiedCount === 0) {
      const next = await Message.findOne({
        conversationId,
        from: 'visitor',
        seq: { $gt: conversation.seqCounter },
      })
        .sort({ seq: 1 })
        .select('seq')
        .lean();
      const moved = await Conversation.updateOne(
        { _id: conversationId, pendingAlertSeq: data.seq },
        { $set: { pendingAlertSeq: next?.seq ?? null } },
      );
      if (next && moved.modifiedCount === 1) {
        await scheduleUnansweredAlert(
          { conversationId: data.conversationId, botId: data.botId, seq: next.seq },
          bot.handoff?.unanswered?.afterMinutes ?? DEFAULT_UNANSWERED_MINUTES,
        );
      }
    }

    return { delivered: result.attempted - result.failed, messages: waiting.length };
  },
);
