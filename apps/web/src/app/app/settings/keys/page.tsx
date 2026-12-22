'use client';

/**
 * docs/09 § Settings → Keys: "add provider key (guided per provider, verify button), label,
 * default per bot; crawler keys."
 *
 * This is the screen the whole BYOK model rests on (CLAUDE.md rule 1), so two things are
 * deliberate. The secret is a password field that is never read back — the API returns only
 * the last four characters, because the ciphertext is `select: false` and nothing can
 * decrypt it into a response. And a key is verified against the provider on save, so a typo
 * is caught here rather than by a visitor getting an error mid-conversation.
 */
import { useState } from 'react';

import {
  Badge,
  Button,
  Card,
  Cell,
  EmptyState,
  ErrorNote,
  Field,
  Loading,
  Row,
  Select,
  Table,
  TextInput,
  useToast,
} from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useAction, useResource } from '@/lib/api/useApi';
import type { ProviderKeySummary } from '@/lib/bots/types';

const STATUS_TONE = {
  ok: 'success',
  invalid: 'danger',
  rate_limited: 'warning',
  unverified: 'neutral',
} as const;

const PROVIDER_HINTS: Record<string, string> = {
  openai: 'Starts with sk-. From platform.openai.com → API keys.',
  anthropic: 'Starts with sk-ant-. From console.anthropic.com → API keys.',
  gemini: 'From aistudio.google.com → Get API key.',
  openai_compatible: 'Any OpenAI-shaped endpoint — Azure, Together, vLLM, Ollama.',
  firecrawl: 'Used for crawling instead of our own fetcher.',
  apify: 'Used for crawling instead of our own fetcher.',
};

export default function KeysPage() {
  const toast = useToast();
  const keys = useResource<{ keys: ProviderKeySummary[] }>('/api/v1/keys');
  const { busy, error, run } = useAction();

  const [provider, setProvider] = useState('openai');
  const [kind, setKind] = useState('chat');
  const [label, setLabel] = useState('');
  const [secret, setSecret] = useState('');
  const [baseUrl, setBaseUrl] = useState('');

  const rows = keys.data?.keys ?? [];

  async function add(): Promise<void> {
    const created = await run(() =>
      apiFetch('/api/v1/keys', {
        method: 'POST',
        body: JSON.stringify({
          provider,
          kind,
          label: label.trim() === '' ? `${provider} ${kind}` : label.trim(),
          secret,
          ...(baseUrl.trim() === '' ? {} : { baseUrl: baseUrl.trim() }),
        }),
      }),
    );
    if (created) {
      toast('Key saved and verified');
      setSecret('');
      setLabel('');
      keys.reload();
    }
  }

  async function verify(id: string): Promise<void> {
    const done = await run(() => apiFetch(`/api/v1/keys/${id}/verify`, { method: 'POST' }));
    if (done) {
      toast('Verified');
      keys.reload();
    }
  }

  async function remove(id: string): Promise<void> {
    const done = await run(() => apiFetch(`/api/v1/keys/${id}`, { method: 'DELETE' }));
    if (done !== null) {
      toast('Key deleted');
      keys.reload();
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card
        title="Add a key"
        description="Chat Ninja never pays for your inference. Every call a bot makes runs on the key you add here."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Provider" hint={PROVIDER_HINTS[provider]}>
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={provider}
                onChange={(event) => setProvider(event.target.value)}
              >
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic</option>
                <option value="gemini">Google Gemini</option>
                <option value="openai_compatible">OpenAI-compatible</option>
                <option value="firecrawl">Firecrawl (crawler)</option>
                <option value="apify">Apify (crawler)</option>
              </Select>
            )}
          </Field>

          <Field label="Used for" hint="A chat key answers; an embedding key indexes your content.">
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={kind}
                onChange={(event) => setKind(event.target.value)}
              >
                <option value="chat">Chat</option>
                <option value="embedding">Embeddings</option>
                <option value="crawler">Crawling</option>
              </Select>
            )}
          </Field>
        </div>

        <Field label="Label" hint="So you can tell two keys apart later.">
          {({ id, describedBy }) => (
            <TextInput
              id={id}
              aria-describedby={describedBy}
              maxLength={80}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={`${provider} ${kind}`}
            />
          )}
        </Field>

        <Field
          label="Secret"
          hint="Encrypted immediately. It is never shown again, here or anywhere."
        >
          {({ id, describedBy }) => (
            <TextInput
              id={id}
              aria-describedby={describedBy}
              type="password"
              autoComplete="off"
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
            />
          )}
        </Field>

        {provider === 'openai_compatible' && (
          <Field label="Base URL" hint="Required for an OpenAI-compatible endpoint.">
            {({ id, describedBy }) => (
              <TextInput
                id={id}
                aria-describedby={describedBy}
                type="url"
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder="https://api.example.com/v1"
              />
            )}
          </Field>
        )}

        {error !== null && <ErrorNote message={error} />}

        <div className="flex justify-end">
          <Button variant="primary" disabled={busy || secret === ''} onClick={() => void add()}>
            {busy ? 'Saving…' : 'Save key'}
          </Button>
        </div>
      </Card>

      <Card title="Your keys">
        {keys.error !== null && <ErrorNote message={keys.error} />}
        {keys.loading && rows.length === 0 && <Loading label="Loading keys" />}

        {!keys.loading && rows.length === 0 && (
          <EmptyState
            title="No keys yet"
            description="Add at least a chat key and an embedding key. Without an embedding key, a bot cannot learn anything."
          />
        )}

        {rows.length > 0 && (
          <Table headers={['Label', 'Provider', 'Used for', 'Key', 'Status', '']}>
            {rows.map((key) => (
              <Row key={key.id}>
                <Cell>{key.label}</Cell>
                <Cell>
                  <span className="text-xs">{key.provider}</span>
                </Cell>
                <Cell>
                  <span className="text-xs">{key.kind}</span>
                </Cell>
                <Cell>
                  <span className="text-xs" data-numeric>
                    ••••{key.last4}
                  </span>
                </Cell>
                <Cell>
                  <Badge tone={STATUS_TONE[key.status]}>{key.status}</Badge>
                </Cell>
                <Cell>
                  <div className="flex gap-1">
                    <Button disabled={busy} onClick={() => void verify(key.id)}>
                      Verify
                    </Button>
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() => {
                        if (confirm(`Delete “${key.label}”? Bots using it will stop answering.`)) {
                          void remove(key.id);
                        }
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
