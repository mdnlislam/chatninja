'use client';

/**
 * Names a new bot. It starts as published live chat with the AI off, so there is no template,
 * model or key to choose before it works.
 */
import { useState } from 'react';

import { Dialog } from '@/components/Dialog';
import { Button, ErrorNote, Field, TextInput } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useAction } from '@/lib/api/useApi';
import type { BotSummary } from '@/lib/bots/types';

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
  const { busy, error, run } = useAction();

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const effectiveSlug = slugEdited ? slug : slugify(name);

  async function submit(): Promise<void> {
    const result = await run(() =>
      apiFetch<{ bot: BotSummary }>('/api/v1/bots', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          slug: effectiveSlug,
        }),
      }),
    );
    if (result) onCreated(result.bot);
  }

  return (
    <Dialog title="New bot" description="You can change both of these later." onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field label="Name">
          {({ id }) => (
            <TextInput
              id={id}
              required
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="My shop"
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
