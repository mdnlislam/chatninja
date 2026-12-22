/**
 * Outbound email. docs/03 § Services (Resend) and docs/11 § Onboarding (nudges).
 *
 * Three drivers behind one interface, chosen by `EMAIL_PROVIDER`:
 *   console — development and CI: writes to an in-memory outbox tests can read;
 *   smtp    — local Mailpit at http://localhost:8025, so a magic link can actually be
 *             clicked during development (Resend has no local emulator);
 *   resend  — production.
 *
 * The in-memory outbox is why the auth suites need no network and no mail server.
 */
import { env, isProduction, logger, redactString } from '@chatninja/shared';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface SentEmail extends EmailMessage {
  sentAt: Date;
  provider: 'console' | 'smtp' | 'resend';
}

const outbox: SentEmail[] = [];

/** Test and development hook: every message the console driver has "sent". */
export function readOutbox(): readonly SentEmail[] {
  return outbox;
}

export function clearOutbox(): void {
  outbox.length = 0;
}

/** Pulls the most recent message addressed to `to`, for asserting on a magic link. */
export function lastEmailTo(to: string): SentEmail | undefined {
  return [...outbox].reverse().find((mail) => mail.to.toLowerCase() === to.toLowerCase());
}

async function sendViaSmtp(message: EmailMessage): Promise<void> {
  const { createTransport } = await import('nodemailer');
  const transport = createTransport(env().SMTP_URL);
  await transport.sendMail({ from: env().EMAIL_FROM, ...message });
}

async function sendViaResend(message: EmailMessage): Promise<void> {
  const { Resend } = await import('resend');
  const client = new Resend(env().RESEND_API_KEY);
  const result = await client.emails.send({
    from: env().EMAIL_FROM,
    to: message.to,
    subject: message.subject,
    text: message.text,
    ...(message.html === undefined ? {} : { html: message.html }),
  });
  if (result.error) throw new Error(`Resend rejected the message: ${result.error.message}`);
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  const provider = env().EMAIL_PROVIDER;

  if (provider === 'smtp') await sendViaSmtp(message);
  else if (provider === 'resend') await sendViaResend(message);

  if (provider === 'console' || !isProduction(env())) {
    outbox.push({ ...message, sentAt: new Date(), provider });
  }

  // The body can contain a magic-link token, so it is never logged — only the envelope.
  logger().info({ to: redactString(message.to), subject: message.subject, provider }, 'email sent');
}
