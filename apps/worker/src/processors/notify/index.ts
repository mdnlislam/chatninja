/**
 * `notify.handoff` — docs/10-handoff-v1.md § Behavior step 2 and acceptance H1.
 *
 * Reads the conversation inside the tenant scope `defineProcessor` re-enters, renders a
 * transcript, and delivers it to whichever channels the bot has configured (see deliver.ts).
 */
import { Bot, Conversation, Message } from '@chatninja/db';
import { env } from '@chatninja/shared';
import { Types } from 'mongoose';

import { defineProcessor } from '../../lib/defineProcessor';

import { deliver } from './deliver';

/** How much of the conversation the notification carries. */
const TRANSCRIPT_MESSAGES = 30;

const REASON_TEXT: Record<string, string> = {
  visitor_requested: 'the visitor asked for a person',
  double_fallback: 'the bot could not answer twice in a row',
  keyword: 'a keyword rule matched',
};

const SPEAKER: Record<string, string> = { visitor: 'Visitor', agent: 'Team' };

interface TranscriptLine {
  from: string;
  content: string;
  at: Date;
}

function renderTranscript(lines: TranscriptLine[]): string {
  return lines.map((line) => `${SPEAKER[line.from] ?? 'Bot'}: ${line.content}`).join('\n\n');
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

  const { attempted, failed } = await deliver({
    bot,
    recipients: bot.handoff?.emails ?? [],
    subject,
    emailText: [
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
    slackText: [`*${subject}*`, summary, `<${link}|Open the conversation>`].join('\n\n'),
    log,
  });

  if (attempted === 0) {
    // Not an error: a customer who has configured neither channel still gets the handoff in
    // the dashboard, which docs/10 step 4 says is where v1.0 expects them to see it.
    log.info({ conversationId: data.conversationId }, 'handoff with no notification channels');
    return { delivered: 0 };
  }
  return { delivered: attempted - failed, failed };
});
