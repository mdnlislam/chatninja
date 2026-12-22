'use client';

/**
 * docs/09 § Bots → Handoff: "triggers, Slack webhook, emails, contact form settings, reply
 * promise text."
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
  const [aiEnabled, setAiEnabled] = useState(bot.aiEnabled);
  const [welcome, setWelcome] = useState(bot.welcome);
  const [keywords, setKeywords] = useState(bot.handoff.triggers.keywords.join('\n'));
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
          aiEnabled,
          // With the AI on, the welcome line is edited in Behavior.
          ...(bot.aiEnabled ? {} : { welcome }),
          handoff: {
            triggers: { ...handoff.triggers, keywords: lines(keywords).slice(0, 30) },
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
      setAiEnabled(result.bot.aiEnabled);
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
      {bot.aiEnabled && (
        <Card
          title="Who answers"
          description="Turn the AI off to use this as plain live chat: every message waits for you in Conversations, and no AI key is needed."
        >
          <Toggle
            label="Let the AI answer first"
            hint="When off, only your team replies."
            checked={aiEnabled}
            onChange={setAiEnabled}
          />
        </Card>
      )}

      {aiEnabled && (
        <Card
          title="When to hand off"
          description="Any one of these moves the conversation to a person and stops the bot answering it."
        >
          <Toggle
            label="The visitor asks for a person"
            hint="Phrases like “talk to a human” or “connect me to support”. Questions that merely mention a person do not count."
            checked={handoff.triggers.onRequest}
            onChange={(next) =>
              setHandoff({ ...handoff, triggers: { ...handoff.triggers, onRequest: next } })
            }
          />
          <Toggle
            label="The bot fails twice in a row"
            hint="Two consecutive fallbacks usually means the answer is not in your content at all."
            checked={handoff.triggers.onDoubleFallback}
            onChange={(next) =>
              setHandoff({ ...handoff, triggers: { ...handoff.triggers, onDoubleFallback: next } })
            }
          />
          <Field label="Keywords" hint="One per line. Matched as whole words, case-insensitively.">
            {({ id, describedBy }) => (
              <TextArea
                id={id}
                aria-describedby={describedBy}
                rows={3}
                value={keywords}
                onChange={(event) => setKeywords(event.target.value)}
                placeholder={'refund\ncancel my account\ncomplaint'}
              />
            )}
          </Field>
        </Card>
      )}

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
        {!bot.aiEnabled && (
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
        )}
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
