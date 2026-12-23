'use client';

/**
 * Replies: who is told about a waiting visitor, and what that visitor sees meanwhile.
 *
 * The Slack webhook is write-only from here. It is a bearer credential — anyone holding it
 * can post into the customer's workspace — so it is stored encrypted and never returned;
 * this form shows whether one is connected and lets you replace or clear it.
 */
import { useState } from 'react';

import { useBot } from '@/components/BotWorkspace';
import {
  Badge,
  Button,
  Card,
  ErrorNote,
  Field,
  TextArea,
  TextInput,
  Toggle,
  useToast,
} from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useAction } from '@/lib/api/useApi';
import type { BotSummary } from '@/lib/bots/types';

export default function HandoffPage() {
  const { bot, setBot } = useBot();
  const toast = useToast();
  const { busy, error, run } = useAction();

  const [handoff, setHandoff] = useState(bot.handoff);
  const [welcome, setWelcome] = useState(bot.welcome);
  const [emails, setEmails] = useState(bot.handoff.emails.join('\n'));
  const [slackUrl, setSlackUrl] = useState('');
  const [clearSlack, setClearSlack] = useState(false);

  const lines = (value: string): string[] =>
    value
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '');

  async function save(): Promise<void> {
    const result = await run(() =>
      apiFetch<{ bot: BotSummary }>(`/api/v1/bots/${bot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          welcome,
          handoff: {
            emails: lines(emails).slice(0, 20),
            contactFormEnabled: handoff.contactFormEnabled,
            replyPromise: handoff.replyPromise,
            unanswered: handoff.unanswered,
          },
          ...(clearSlack
            ? { slackWebhookUrl: '' }
            : slackUrl.trim() === ''
              ? {}
              : { slackWebhookUrl: slackUrl.trim() }),
        }),
      }),
    );
    if (result) {
      setBot(result.bot);
      setHandoff(result.bot.handoff);
      setSlackUrl('');
      setClearSlack(false);
      toast('Reply settings saved');
    }
  }

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Card
        title="Who to tell"
        description="Both channels are tried; if one fails the other still goes out."
      >
        <Field
          label="Email addresses"
          hint="One per line. Leave empty to send unanswered-message emails to the account owner."
        >
          {({ id, describedBy }) => (
            <TextArea
              id={id}
              aria-describedby={describedBy}
              rows={3}
              value={emails}
              onChange={(event) => setEmails(event.target.value)}
            />
          )}
        </Field>

        <Toggle
          label="Email us when nobody has replied"
          hint="Sent once per wait, and cancelled if someone replies or closes the conversation first."
          checked={handoff.unanswered.enabled}
          onChange={(next) =>
            setHandoff({ ...handoff, unanswered: { ...handoff.unanswered, enabled: next } })
          }
        />
        {handoff.unanswered.enabled && (
          <Field label="Minutes to wait before emailing" hint="From 1 to 1440 (24 hours).">
            {({ id, describedBy }) => (
              <TextInput
                id={id}
                aria-describedby={describedBy}
                type="number"
                min={1}
                max={1440}
                required
                value={handoff.unanswered.afterMinutes || ''}
                onChange={(event) =>
                  setHandoff({
                    ...handoff,
                    unanswered: {
                      ...handoff.unanswered,
                      afterMinutes: Math.trunc(Number(event.target.value)),
                    },
                  })
                }
              />
            )}
          </Field>
        )}

        <Field
          label="Slack incoming webhook"
          hint="Stored encrypted and never shown again. Leave empty to keep the current one."
        >
          {({ id, describedBy }) => (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <TextInput
                  id={id}
                  aria-describedby={describedBy}
                  type="url"
                  placeholder="https://hooks.slack.com/services/…"
                  value={slackUrl}
                  disabled={clearSlack}
                  onChange={(event) => setSlackUrl(event.target.value)}
                />
                {bot.handoff.slackEnabled && <Badge tone="success">connected</Badge>}
              </div>
              {bot.handoff.slackEnabled && (
                <Toggle
                  label="Disconnect Slack"
                  checked={clearSlack}
                  onChange={(next) => {
                    setClearSlack(next);
                    if (next) setSlackUrl('');
                  }}
                />
              )}
            </div>
          )}
        </Field>
      </Card>

      <Card title="What the visitor sees" description="In the chat box on your website.">
        <Field
          label="Welcome message"
          hint="The first line in the chat, before anyone has written."
        >
          {({ id, describedBy }) => (
            <TextArea
              id={id}
              aria-describedby={describedBy}
              rows={2}
              maxLength={2000}
              value={welcome}
              onChange={(event) => setWelcome(event.target.value)}
            />
          )}
        </Field>
        <Toggle
          label="Ask for their email"
          hint="Creates a lead so you can reply. Without it, the visitor is told someone will follow up and nothing is captured."
          checked={handoff.contactFormEnabled}
          onChange={(next) => setHandoff({ ...handoff, contactFormEnabled: next })}
        />
        <Field label="Reply promise" hint="Completes the sentence “A person will reply within …”.">
          {({ id, describedBy }) => (
            <TextInput
              id={id}
              aria-describedby={describedBy}
              maxLength={120}
              value={handoff.replyPromise}
              onChange={(event) => setHandoff({ ...handoff, replyPromise: event.target.value })}
            />
          )}
        </Field>
      </Card>

      {error !== null && <ErrorNote message={error} />}

      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save reply settings'}
        </Button>
      </div>
    </form>
  );
}
