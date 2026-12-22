'use client';

/**
 * docs/09 § Bots → Behavior: "template, system prompt editor, persona, strictness selector
 * (three cards with plain-language explanations), fallback text, guardrails toggles,
 * welcome, suggested questions, language."
 *
 * Strictness gets cards rather than a dropdown for a reason docs/09 states outright: it is
 * the setting that decides whether the bot ever guesses, and "Balanced" means nothing
 * without the sentence next to it.
 */
import { useState } from 'react';

import { useBot } from '@/components/BotWorkspace';
import {
  Button,
  Card,
  ErrorNote,
  Field,
  Select,
  TextArea,
  TextInput,
  Toggle,
  useToast,
} from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useAction } from '@/lib/api/useApi';
import type { BotSummary } from '@/lib/bots/types';

const STRICTNESS = [
  {
    id: 'strict',
    label: 'Strict',
    description:
      'Only answers from your content. If it cannot find an answer, it says so. Nothing is ever invented.',
  },
  {
    id: 'balanced',
    label: 'Balanced',
    description:
      'Answers from your content, and may add a short general note when the match is weak — flagged as such.',
  },
  {
    id: 'permissive',
    label: 'Permissive',
    description:
      'Will answer from general knowledge when your content has nothing. Fastest to feel useful, easiest to be wrong.',
  },
] as const;

const LANGUAGES = [
  ['auto', 'Match the visitor'],
  ['en', 'English'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['pt', 'Portuguese'],
  ['nl', 'Dutch'],
  ['ar', 'Arabic'],
  ['ja', 'Japanese'],
] as const;

export default function BehaviorPage() {
  const { bot, setBot } = useBot();
  const toast = useToast();
  const { busy, error, run } = useAction();

  const [draft, setDraft] = useState<BotSummary>(bot);
  const [suggested, setSuggested] = useState(bot.suggested.join('\n'));
  const [blocked, setBlocked] = useState(bot.guardrails.blockedTopics.join('\n'));

  const patch = (partial: Partial<BotSummary>): void =>
    setDraft((current) => ({ ...current, ...partial }));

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
          template: draft.template,
          systemPrompt: draft.systemPrompt,
          persona: draft.persona,
          strictness: draft.strictness,
          fallbackText: draft.fallbackText,
          welcome: draft.welcome,
          suggested: lines(suggested).slice(0, 6),
          language: draft.language,
          guardrails: { ...draft.guardrails, blockedTopics: lines(blocked).slice(0, 20) },
        }),
      }),
    );
    if (result) {
      setBot(result.bot);
      setDraft(result.bot);
      toast('Behaviour saved');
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
      <Card title="Voice" description="How the bot introduces itself and how it writes.">
        <Field label="Display name" hint="Shown in the widget header. Defaults to the bot's name.">
          {({ id, describedBy }) => (
            <TextInput
              id={id}
              aria-describedby={describedBy}
              maxLength={80}
              value={draft.persona.name}
              onChange={(event) =>
                patch({ persona: { ...draft.persona, name: event.target.value } })
              }
              placeholder={bot.name}
            />
          )}
        </Field>

        <Field label="Avatar URL" hint="Optional. Square images look best.">
          {({ id, describedBy }) => (
            <TextInput
              id={id}
              aria-describedby={describedBy}
              type="url"
              value={draft.persona.avatarUrl}
              onChange={(event) =>
                patch({ persona: { ...draft.persona, avatarUrl: event.target.value } })
              }
            />
          )}
        </Field>

        <Field
          label="System prompt"
          hint="The standing instruction. Citation and grounding rules are added automatically — do not restate them here."
        >
          {({ id, describedBy }) => (
            <TextArea
              id={id}
              aria-describedby={describedBy}
              rows={7}
              maxLength={20000}
              value={draft.systemPrompt}
              onChange={(event) => patch({ systemPrompt: event.target.value })}
            />
          )}
        </Field>

        <Field label="Language">
          {({ id }) => (
            <Select
              id={id}
              value={draft.language}
              onChange={(event) => patch({ language: event.target.value })}
            >
              {LANGUAGES.map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </Card>

      <Card title="Strictness" description="How far the bot may go beyond what you have given it.">
        <fieldset className="grid gap-3 sm:grid-cols-3">
          <legend className="sr-only">Strictness</legend>
          {STRICTNESS.map((option) => {
            const active = draft.strictness === option.id;
            return (
              <label
                key={option.id}
                className="flex cursor-pointer flex-col gap-1.5 rounded-[var(--radius-card)] border p-3"
                style={{
                  borderColor: active ? 'var(--cn-accent)' : 'var(--cn-border)',
                  background: active ? 'var(--cn-accent-subtle)' : 'transparent',
                }}
              >
                <span className="flex items-center gap-2 text-sm font-medium">
                  <input
                    type="radio"
                    name="strictness"
                    value={option.id}
                    checked={active}
                    onChange={() => patch({ strictness: option.id })}
                    className="accent-[var(--cn-accent)]"
                  />
                  {option.label}
                </span>
                <span className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }}>
                  {option.description}
                </span>
              </label>
            );
          })}
        </fieldset>

        <Field
          label="Fallback"
          hint="Sent verbatim under Strict when nothing in your content matches."
        >
          {({ id, describedBy }) => (
            <TextArea
              id={id}
              aria-describedby={describedBy}
              rows={2}
              maxLength={2000}
              value={draft.fallbackText}
              onChange={(event) => patch({ fallbackText: event.target.value })}
            />
          )}
        </Field>
      </Card>

      <Card title="First impression" description="What a visitor sees before they type.">
        <Field label="Welcome message">
          {({ id }) => (
            <TextArea
              id={id}
              rows={2}
              maxLength={2000}
              value={draft.welcome}
              onChange={(event) => patch({ welcome: event.target.value })}
            />
          )}
        </Field>

        <Field
          label="Suggested questions"
          hint="One per line, up to six. Shown as chips before the first message."
        >
          {({ id, describedBy }) => (
            <TextArea
              id={id}
              aria-describedby={describedBy}
              rows={4}
              value={suggested}
              onChange={(event) => setSuggested(event.target.value)}
            />
          )}
        </Field>
      </Card>

      <Card
        title="Guardrails"
        description="Blocked topics cost one extra model call per message on your key, so leave the list empty unless you need it."
      >
        <Field
          label="Blocked topics"
          hint="One per line. The bot declines and offers a person instead."
        >
          {({ id, describedBy }) => (
            <TextArea
              id={id}
              aria-describedby={describedBy}
              rows={3}
              value={blocked}
              onChange={(event) => setBlocked(event.target.value)}
            />
          )}
        </Field>

        <Toggle
          label="Never discuss competitors"
          checked={draft.guardrails.noCompetitors}
          onChange={(next) => patch({ guardrails: { ...draft.guardrails, noCompetitors: next } })}
        />
        <Toggle
          label="Never give legal or medical advice"
          checked={draft.guardrails.noLegalMedical}
          onChange={(next) => patch({ guardrails: { ...draft.guardrails, noLegalMedical: next } })}
        />
      </Card>

      {error !== null && <ErrorNote message={error} />}

      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save behaviour'}
        </Button>
      </div>
    </form>
  );
}
