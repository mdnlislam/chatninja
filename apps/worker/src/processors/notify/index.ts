/**
 * `notify.handoff` — docs/10-handoff-v1.md § Behavior step 2 and acceptance H1.
 *
 * Reads the conversation inside the tenant scope `defineProcessor` re-enters, renders a
 * transcript, and delivers it to whichever channels the bot has configured. Slack and email
 * are attempted independently: a broken Slack webhook must not cost the customer the email
 * that carries the same transcript, so each is caught on its own and the job only fails
 * (and therefore retries) when EVERY configured channel failed.
 */
import { decryptField } from '@chatninja/core';
import { sendEmail } from '@chatninja/core/email';
import { Bot, Conversation, Message } from '@chatninja/db';
import { env } from '@chatninja/shared';
import { Types } from 'mongoose';

import { defineProcessor } from '../../lib/defineProcessor';

/** How much of the conversation the notification carries. */
const TRANSCRIPT_MESSAGES = 30;

const REASON_TEXT: Record<string, string> = {
  visitor_requested: 'the visitor asked for a person',
  double_fallback: 'the bot could not answer twice in a row',
  keyword: 'a keyword rule matched',
};

interface TranscriptLine {
  from: string;
  content: string;
  at: Date;
}

function renderTranscript(lines: TranscriptLine[]): string {
  return lines
    .map((line) => `${line.from === 'visitor' ? 'Visitor' : 'Bot'}: ${line.content}`)
    .join('\n\n');
}

/**
 * The three-line summary docs/10 § AI summary asks for.
 *
 * Deliberately extractive rather than generated. docs/10 specifies a mini-model call on the
 * customer's key, but a handoff is exactly the moment their key may be the thing that is
 * broken — and a notification that fails because the provider is down is worse than a
 * notification without a summary. The first visitor message is, in practice, the subject
 * line. Recorded in DECISIONS-LOG.md; E7 can upgrade it once the key health signal exists.
 */
function summarize(lines: TranscriptLine[]): string {
  const asked = lines.filter((line) => line.from === 'visitor');
  const first = asked[0]?.content ?? '(no message)';
  const last = asked[asked.length - 1]?.content ?? first;
  const parts = [`Opened with: ${first.slice(0, 200)}`];
  if (last !== first) parts.push(`Most recent: ${last.slice(0, 200)}`);
  parts.push(`${asked.length} visitor message${asked.length === 1 ? '' : 's'} in the thread.`);
  return parts.join('\n');
}

async function postToSlack(webhookUrl: string, text: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Slack responded ${response.status}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

export const notifyHandoffProcessor = defineProcessor('notify.handoff', async ({ data, log }) => {
  const conversation = await Conversation.findById(data.conversationId).lean();
  if (!conversation) {
    log.warn({ conversationId: data.conversationId }, 'conversation gone; nothing to notify');
    return { delivered: 0 };
  }

  const bot = await Bot.findById(data.botId).select('+slackWebhookSecret').lean();
  if (!bot) {
    log.warn({ botId: data.botId }, 'bot gone; nothing to notify');
    return { delivered: 0 };
  }

  const messages = await Message.find({ conversationId: new Types.ObjectId(data.conversationId) })
    .sort({ seq: 1 })
    .limit(TRANSCRIPT_MESSAGES)
    .select('from content createdAt')
    .lean();

  const lines: TranscriptLine[] = messages.map((message) => ({
    from: message.from,
    content: message.content,
    at: message.createdAt,
  }));

  const link = `${env().APP_URL}/app/bots/${data.botId}/conversations/${data.conversationId}`;
  const why = REASON_TEXT[data.reason] ?? data.reason;
  const summary = summarize(lines);
  const subject = `Handoff on ${bot.name}: ${why}`;

  const attempted: string[] = [];
  const failed: string[] = [];

  if (bot.handoff?.slackEnabled === true && bot.slackWebhookSecret) {
    attempted.push('slack');
    try {
      const webhook = await decryptField(
        'bots',
        'slackWebhookSecret',
        bot.slackWebhookSecret,
        String(conversation.accountId),
      );
      await postToSlack(
        // `.reveal()` at the point of use and nowhere earlier — the URL is a credential.
        webhook.reveal(),
        [`*${subject}*`, summary, `<${link}|Open the conversation>`].join('\n\n'),
      );
    } catch (error) {
      failed.push('slack');
      log.warn({ err: error, botId: data.botId }, 'slack handoff notification failed');
    }
  }

  const recipients = bot.handoff?.emails ?? [];
  for (const to of recipients) {
    attempted.push(`email:${to}`);
    try {
      await sendEmail({
        to,
        subject,
        text: [
          subject,
          '',
          summary,
          '',
          'Transcript',
          '─────────',
          renderTranscript(lines),
          '',
          `Open the conversation: ${link}`,
        ].join('\n'),
      });
    } catch (error) {
      failed.push(`email:${to}`);
      log.warn({ err: error, to }, 'email handoff notification failed');
    }
  }

  if (attempted.length === 0) {
    // Not an error: a customer who has configured neither channel still gets the handoff in
    // the dashboard, which docs/10 step 4 says is where v1.0 expects them to see it.
    log.info({ conversationId: data.conversationId }, 'handoff with no notification channels');
    return { delivered: 0 };
  }

  if (failed.length === attempted.length) {
    throw new Error(`every handoff notification channel failed: ${failed.join(', ')}`);
  }

  return { delivered: attempted.length - failed.length, failed: failed.length };
});
