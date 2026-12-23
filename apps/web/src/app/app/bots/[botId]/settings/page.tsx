'use client';

/**
 * docs/09 § Bots → Settings: name, publishing, the visitor rate limit, and deleting the bot.
 */
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useBot } from '@/components/BotWorkspace';
import { Button, Card, ErrorNote, Field, Select, TextInput, useToast } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useAction } from '@/lib/api/useApi';
import type { BotSummary } from '@/lib/bots/types';

export default function BotSettingsPage() {
  const { bot, setBot } = useBot();
  const router = useRouter();
  const toast = useToast();
  const { busy, error, run } = useAction();

  const [draft, setDraft] = useState(bot);

  const patch = (partial: Partial<BotSummary>): void =>
    setDraft((current) => ({ ...current, ...partial }));

  async function save(): Promise<void> {
    const result = await run(() =>
      apiFetch<{ bot: BotSummary }>(`/api/v1/bots/${bot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: draft.name,
          status: draft.status,
          rateLimit: draft.rateLimit,
        }),
      }),
    );
    if (result) {
      setBot(result.bot);
      setDraft(result.bot);
      toast('Settings saved');
    }
  }

  async function remove(): Promise<void> {
    const done = await run(() => apiFetch(`/api/v1/bots/${bot.id}`, { method: 'DELETE' }));
    if (done !== null) {
      toast('Bot deleted');
      router.push('/app');
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card title="Basics">
        <Field label="Name">
          {({ id }) => (
            <TextInput
              id={id}
              maxLength={120}
              value={draft.name}
              onChange={(event) => patch({ name: event.target.value })}
            />
          )}
        </Field>

        <Field
          label="Status"
          hint="Only a published bot appears on your site and on the hosted page."
        >
          {({ id, describedBy }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              value={draft.status}
              onChange={(event) => patch({ status: event.target.value as BotSummary['status'] })}
            >
              <option value="draft">Draft</option>
              <option value="published">Published</option>
              <option value="archived">Archived</option>
            </Select>
          )}
        </Field>
      </Card>

      <Card title="Limits" description="Sensible defaults; change them if you have a reason.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Messages per visitor per 10 minutes"
            hint="Above this, the visitor is asked to slow down."
          >
            {({ id, describedBy }) => (
              <TextInput
                id={id}
                aria-describedby={describedBy}
                type="number"
                min={1}
                max={500}
                value={draft.rateLimit.perVisitorPer10m}
                onChange={(event) =>
                  patch({ rateLimit: { perVisitorPer10m: Number(event.target.value) } })
                }
              />
            )}
          </Field>
        </div>
      </Card>

      {error !== null && <ErrorNote message={error} />}

      <div className="flex justify-end">
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save settings'}
        </Button>
      </div>

      <Card
        title="Delete this bot"
        description="Removes the bot, its conversations and its leads. This cannot be undone."
      >
        <div>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              if (confirm(`Delete “${bot.name}” and everything it has collected?`)) {
                void remove();
              }
            }}
          >
            Delete bot
          </Button>
        </div>
      </Card>
    </div>
  );
}
