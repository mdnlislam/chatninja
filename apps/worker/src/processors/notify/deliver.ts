/**
 * Sends one notification to every channel a bot has configured.
 *
 * Slack and each email address are attempted independently: a broken Slack webhook must not
 * cost the customer the email carrying the same news. It throws, so the job retries, only
 * when EVERY channel failed.
 */
import { decryptField } from '@chatninja/core';
import { sendEmail } from '@chatninja/core/email';
import type { BotDocument } from '@chatninja/db/models';
import type { logger } from '@chatninja/shared';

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

export async function deliver(options: {
  /** Loaded with `+slackWebhookSecret`. */
  bot: BotDocument;
  recipients: readonly string[];
  subject: string;
  emailText: string;
  slackText: string;
  log: ReturnType<typeof logger>;
}): Promise<{ attempted: number; failed: number }> {
  const { bot, log } = options;
  const attempted: string[] = [];
  const failed: string[] = [];

  if (bot.handoff?.slackEnabled === true && bot.slackWebhookSecret) {
    attempted.push('slack');
    try {
      const webhook = await decryptField(
        'bots',
        'slackWebhookSecret',
        bot.slackWebhookSecret,
        String(bot.accountId),
      );
      // `.reveal()` at the point of use and nowhere earlier — the URL is a credential.
      await postToSlack(webhook.reveal(), options.slackText);
    } catch (error) {
      failed.push('slack');
      log.warn({ err: error }, 'slack notification failed');
    }
  }

  for (const to of options.recipients) {
    attempted.push(`email:${to}`);
    try {
      await sendEmail({ to, subject: options.subject, text: options.emailText });
    } catch (error) {
      failed.push(`email:${to}`);
      log.warn({ err: error, to }, 'email notification failed');
    }
  }

  if (attempted.length > 0 && failed.length === attempted.length) {
    throw new Error(`every notification channel failed: ${failed.join(', ')}`);
  }
  return { attempted: attempted.length, failed: failed.length };
}
