'use client';

/**
 * docs/09 § Bots: "Create: template picker → name → provider/model (key required or trial)
 * → done; opens the bot workspace."
 *
 * The key step is the one that matters and the one most easily got wrong. A bot with no
 * EMBEDDING key cannot ingest anything at all — the embed processor refuses the trial key
 * (docs/02: the trial is for the playground, not for building a knowledge base) — so this
 * form says so at the point of choosing, rather than letting someone create a bot, add a
 * website, and discover it silently never finishes.
 */
import { useState } from 'react';

import { Dialog } from '@/components/Dialog';
import { Button, ErrorNote, Field, Select, TextInput } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useAction, useResource } from '@/lib/api/useApi';
import type { BotSummary, ProviderKeySummary } from '@/lib/bots/types';

const TEMPLATES = [
  { id: 'support', label: 'Customer support', hint: 'Answers questions, offers a person.' },
  { id: 'sales', label: 'Sales assistant', hint: 'Qualifies interest, captures leads.' },
  { id: 'docs', label: 'Documentation', hint: 'Precise answers with source links.' },
  { id: 'ecommerce', label: 'Online store', hint: 'Shipping, returns, sizing.' },
  { id: 'custom', label: 'Start from scratch', hint: 'An empty prompt you write.' },
] as const;

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function CreateBotDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (bot: BotSummary) => void;
}) {
  const keys = useResource<{ keys: ProviderKeySummary[] }>('/api/v1/keys');
  const { busy, error, run } = useAction();

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [template, setTemplate] = useState<string>('support');
  const [chatKeyId, setChatKeyId] = useState('');
  const [embeddingKeyId, setEmbeddingKeyId] = useState('');

  const chatKeys = (keys.data?.keys ?? []).filter((key) => key.kind === 'chat');
  const embeddingKeys = (keys.data?.keys ?? []).filter((key) => key.kind === 'embedding');
  const effectiveSlug = slugEdited ? slug : slugify(name);

  async function submit(): Promise<void> {
    const result = await run(() =>
      apiFetch<{ bot: BotSummary }>('/api/v1/bots', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          slug: effectiveSlug,
          template,
          ...(chatKeyId === '' ? {} : { chatKeyId }),
          ...(embeddingKeyId === '' ? {} : { embeddingKeyId }),
        }),
      }),
    );
    if (result) onCreated(result.bot);
  }

  return (
    <Dialog
      title="New bot"
      description="You can change every one of these later."
      onClose={onClose}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field label="Template">
          {({ id }) => (
            <Select id={id} value={template} onChange={(event) => setTemplate(event.target.value)}>
              {TEMPLATES.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label} — {option.hint}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <Field label="Name">
          {({ id }) => (
            <TextInput
              id={id}
              required
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Support assistant"
            />
          )}
        </Field>

        <Field label="Slug" hint="Used in the hosted page URL.">
          {({ id, describedBy }) => (
            <TextInput
              id={id}
              aria-describedby={describedBy}
              required
              pattern="[a-z0-9\-]+"
              maxLength={60}
              value={effectiveSlug}
              onChange={(event) => {
                setSlugEdited(true);
                setSlug(slugify(event.target.value));
              }}
            />
          )}
        </Field>

        <Field
          label="Chat key"
          hint="Leave empty to use the 50-message trial key while you try things out."
        >
          {({ id, describedBy }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              value={chatKeyId}
              onChange={(event) => setChatKeyId(event.target.value)}
            >
              <option value="">Trial key (50 messages)</option>
              {chatKeys.map((key) => (
                <option key={key.id} value={key.id}>
                  {key.label} · {key.provider} · ••{key.last4}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <Field
          label="Embedding key"
          hint="Required before this bot can learn anything — the trial key does not cover embeddings."
        >
          {({ id, describedBy }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              value={embeddingKeyId}
              onChange={(event) => setEmbeddingKeyId(event.target.value)}
            >
              <option value="">Choose later</option>
              {embeddingKeys.map((key) => (
                <option key={key.id} value={key.id}>
                  {key.label} · {key.provider} · ••{key.last4}
                </option>
              ))}
            </Select>
          )}
        </Field>

        {embeddingKeys.length === 0 && !keys.loading && (
          <p className="text-2xs" style={{ color: 'var(--cn-warning-text)' }}>
            You have no embedding key yet. Add one in Settings → Keys before adding sources.
          </p>
        )}

        {error !== null && <ErrorNote message={error} />}

        <footer className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy || name.trim() === ''}>
            {busy ? 'Creating…' : 'Create bot'}
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}
