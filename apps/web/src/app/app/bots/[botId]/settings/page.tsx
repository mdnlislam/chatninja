'use client';

/**
 * docs/09 § Bots → Settings: "cache, rate limit, retention, delete bot" — plus the model
 * and key selection, which is the thing a new bot most often needs and which lives nowhere
 * else.
 *
 * Publishing is here too. It is one field, but it is the field that decides whether the
 * hosted page answers strangers, so it gets its own card and a sentence saying so.
 */
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useBot } from '@/components/BotWorkspace';
import {
  Badge,
  Button,
  Card,
  ErrorNote,
  Field,
  Select,
  TextInput,
  Toggle,
  useToast,
} from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useAction, useResource } from '@/lib/api/useApi';
import type { BotSummary, ProviderKeySummary } from '@/lib/bots/types';

/**
 * A short, explicit model list rather than a free-text box.
 *
 * The context window and the cost estimate are looked up per model in packages/llm; a model
 * name nobody has a window for falls back to 16k, which silently truncates knowledge. A
 * customer who needs another model can still set it through the API.
 */
const MODELS: Record<string, string[]> = {
  openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
  anthropic: ['claude-haiku-4-5-20251001', 'claude-sonnet-5', 'claude-opus-5'],
  gemini: ['gemini-2.0-flash', 'gemini-2.5-pro'],
  openai_compatible: ['gpt-4o-mini'],
};

const EMBEDDING_MODELS: Record<string, string[]> = {
  openai: ['text-embedding-3-small', 'text-embedding-3-large'],
  gemini: ['text-embedding-004'],
  openai_compatible: ['text-embedding-3-small'],
  anthropic: ['text-embedding-3-small'],
};

export default function BotSettingsPage() {
  const { bot, setBot } = useBot();
  const router = useRouter();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const keys = useResource<{ keys: ProviderKeySummary[] }>('/api/v1/keys');

  const [draft, setDraft] = useState(bot);

  const chatKeys = (keys.data?.keys ?? []).filter((key) => key.kind === 'chat');
  const embeddingKeys = (keys.data?.keys ?? []).filter((key) => key.kind === 'embedding');
  const patch = (partial: Partial<BotSummary>): void =>
    setDraft((current) => ({ ...current, ...partial }));

  async function save(): Promise<void> {
    const result = await run(() =>
      apiFetch<{ bot: BotSummary }>(`/api/v1/bots/${bot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: draft.name,
          status: draft.status,
          provider: draft.provider,
          model: draft.model,
          embeddingModel: draft.embeddingModel,
          temperature: draft.temperature,
          chatKeyId: draft.chatKeyId,
          embeddingKeyId: draft.embeddingKeyId,
          cache: draft.cache,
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

  /**
   * Changing the embedding model invalidates every vector the bot has: the old ones were
   * produced by a different model, usually with a different dimensionality, so they cannot
   * be compared with new query vectors. Saying so here is cheaper than a mystifying drop in
   * answer quality.
   */
  const embeddingChanged = draft.embeddingModel !== bot.embeddingModel && bot.stats.chunks > 0;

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

      {bot.aiEnabled && (
        <Card
          title="Model and keys"
          description="Every call runs on your own key. We never proxy inference on ours, apart from the 50-message trial."
        >
          <Field label="Provider">
            {({ id }) => (
              <Select
                id={id}
                value={draft.provider}
                onChange={(event) => {
                  const provider = event.target.value;
                  patch({
                    provider,
                    model: MODELS[provider]?.[0] ?? draft.model,
                    embeddingModel: EMBEDDING_MODELS[provider]?.[0] ?? draft.embeddingModel,
                  });
                }}
              >
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic</option>
                <option value="gemini">Google Gemini</option>
                <option value="openai_compatible">OpenAI-compatible</option>
              </Select>
            )}
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Chat model">
              {({ id }) => (
                <Select
                  id={id}
                  value={draft.model}
                  onChange={(event) => patch({ model: event.target.value })}
                >
                  {(MODELS[draft.provider] ?? [draft.model]).map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                </Select>
              )}
            </Field>

            <Field label="Temperature" hint="Lower is more literal. 0.3 suits support.">
              {({ id, describedBy }) => (
                <TextInput
                  id={id}
                  aria-describedby={describedBy}
                  type="number"
                  step={0.1}
                  min={0}
                  max={2}
                  value={draft.temperature}
                  onChange={(event) => patch({ temperature: Number(event.target.value) })}
                />
              )}
            </Field>

            <Field
              label="Chat key"
              hint="Empty means the trial key, capped at 50 messages for the account."
            >
              {({ id, describedBy }) => (
                <Select
                  id={id}
                  aria-describedby={describedBy}
                  value={draft.chatKeyId ?? ''}
                  onChange={(event) => patch({ chatKeyId: event.target.value || null })}
                >
                  <option value="">Trial key</option>
                  {chatKeys.map((key) => (
                    <option key={key.id} value={key.id}>
                      {key.label} · ••{key.last4}
                    </option>
                  ))}
                </Select>
              )}
            </Field>

            <Field label="Embedding key" hint="Required. Nothing can be indexed without one.">
              {({ id, describedBy }) => (
                <Select
                  id={id}
                  aria-describedby={describedBy}
                  value={draft.embeddingKeyId ?? ''}
                  onChange={(event) => patch({ embeddingKeyId: event.target.value || null })}
                >
                  <option value="">Not connected</option>
                  {embeddingKeys.map((key) => (
                    <option key={key.id} value={key.id}>
                      {key.label} · ••{key.last4}
                    </option>
                  ))}
                </Select>
              )}
            </Field>

            <Field label="Embedding model">
              {({ id }) => (
                <Select
                  id={id}
                  value={draft.embeddingModel}
                  onChange={(event) => patch({ embeddingModel: event.target.value })}
                >
                  {(EMBEDDING_MODELS[draft.provider] ?? [draft.embeddingModel]).map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>

          {embeddingChanged && (
            <p className="text-2xs" style={{ color: 'var(--cn-warning-text)' }}>
              Changing the embedding model makes this bot&apos;s existing{' '}
              <span data-numeric>{bot.stats.chunks}</span> chunks unusable — re-sync every source
              after saving.
            </p>
          )}

          {draft.embeddingKeyId === null && (
            <Badge tone="warning">No embedding key connected</Badge>
          )}
        </Card>
      )}

      <Card title="Limits" description="Sensible defaults; change them if you have a reason.">
        {bot.aiEnabled && (
          <Toggle
            label="Cache repeated answers"
            hint="Identical questions are served from Redis until the content changes. Cheaper and much faster."
            checked={draft.cache.enabled}
            onChange={(next) => patch({ cache: { ...draft.cache, enabled: next } })}
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {bot.aiEnabled && (
            <Field label="Cache lifetime (hours)">
              {({ id }) => (
                <TextInput
                  id={id}
                  type="number"
                  min={1}
                  max={720}
                  value={draft.cache.ttlHours}
                  onChange={(event) =>
                    patch({ cache: { ...draft.cache, ttlHours: Number(event.target.value) } })
                  }
                />
              )}
            </Field>
          )}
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
        description="Removes the bot, its sources, its vectors, its conversations and its leads. This cannot be undone."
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
