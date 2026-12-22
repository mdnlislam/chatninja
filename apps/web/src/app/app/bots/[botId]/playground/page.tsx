'use client';

/**
 * docs/09 § Bots → Playground: "chat with citations panel, 'why this answer' (retrieved
 * chunks with scores), strictness toggle for comparison."
 *
 * It talks to the same `POST /api/v1/chat` the widget does, with `debug: true` and a
 * dashboard session — which is what unlocks the `retrieval` event. That event carries every
 * chunk considered and its score, INCLUDING the ones the bot did not cite, which is the
 * interesting half: "why did it say that" is usually answered by what ranked just below.
 *
 * The strictness override is per-request and never written to the bot, so comparing Strict
 * against Permissive cannot accidentally reconfigure a live bot.
 */
import { useRef, useState } from 'react';

import { useBot } from '@/components/BotWorkspace';
import { Badge, Button, Card, ErrorNote, Field, Select, TextArea } from '@/components/ui';

interface Turn {
  role: 'you' | 'bot';
  text: string;
}

interface RetrievedChunk {
  chunkId: string;
  title: string | null;
  url: string | null;
  score: number;
  authoritative: boolean;
  content: string;
}

interface Citation {
  title: string | null;
  url: string | null;
  snippet: string;
  score: number;
}

/** Splits an SSE stream into frames. Same parser shape as the widget's, for the same reason. */
async function* frames(
  response: Response,
): AsyncGenerator<{ event: string; data: Record<string, unknown> }> {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let split = buffer.indexOf('\n\n');
    while (split !== -1) {
      const raw = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      split = buffer.indexOf('\n\n');

      let event = 'message';
      const data: string[] = [];
      for (const line of raw.split('\n')) {
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trim());
      }
      if (data.length === 0) continue;
      try {
        yield { event, data: JSON.parse(data.join('\n')) as Record<string, unknown> };
      } catch {
        // A truncated frame is not worth ending the stream for.
      }
    }
  }
}

function csrf(): string {
  const match = document.cookie.split('; ').find((part) => part.startsWith('_cn_csrf='));
  return match ? decodeURIComponent(match.slice('_cn_csrf='.length)) : '';
}

export default function PlaygroundPage() {
  const { bot } = useBot();

  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [strictness, setStrictness] = useState<string>(bot.strictness);
  const [citations, setCitations] = useState<Citation[]>([]);
  const [retrieved, setRetrieved] = useState<RetrievedChunk[]>([]);

  /*
   * A fresh visitor id per page load, so the playground never continues a real visitor's
   * conversation and a reload always starts clean. It is not persisted anywhere.
   */
  const sid = useRef(`playground-${Math.random().toString(36).slice(2)}-${String(Date.now())}`);

  async function ask(question: string): Promise<void> {
    const trimmed = question.trim();
    if (trimmed === '' || busy) return;

    setBusy(true);
    setError(null);
    setCitations([]);
    setRetrieved([]);
    setTurns((current) => [...current, { role: 'you', text: trimmed }, { role: 'bot', text: '' }]);

    const replaceText = (text: string): void =>
      setTurns((current) =>
        current.map((turn, index) => (index === current.length - 1 ? { ...turn, text } : turn)),
      );

    const append = (chunk: string): void =>
      setTurns((current) =>
        current.map((turn, index) =>
          index === current.length - 1 ? { ...turn, text: turn.text + chunk } : turn,
        ),
      );

    try {
      const response = await fetch('/api/v1/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-cn-csrf': csrf() },
        credentials: 'same-origin',
        body: JSON.stringify({
          botId: bot.id,
          sid: sid.current,
          message: trimmed,
          channel: 'api',
          strictness,
          debug: true,
        }),
      });

      if (!response.ok) {
        const problem = (await response.json().catch(() => ({}))) as { title?: string };
        throw new Error(problem.title ?? `Chat failed with ${String(response.status)}`);
      }

      for await (const frame of frames(response)) {
        if (frame.event === 'token') {
          const text = frame.data['text'];
          if (typeof text === 'string') append(text);
        } else if (frame.event === 'replace') {
          const text = frame.data['text'];
          if (typeof text === 'string') replaceText(text);
        } else if (frame.event === 'citations') {
          setCitations((frame.data['citations'] ?? []) as Citation[]);
        } else if (frame.event === 'retrieval') {
          setRetrieved((frame.data['chunks'] ?? []) as RetrievedChunk[]);
        } else if (frame.event === 'error') {
          const message = frame.data['message'];
          setError(typeof message === 'string' ? message : 'The bot could not answer.');
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The bot could not answer.');
    } finally {
      setBusy(false);
    }
  }

  const citedIds = new Set(citations.map((citation) => citation.url ?? citation.title));

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <div className="flex flex-col gap-4">
        <Card
          title="Playground"
          description="Exactly the pipeline the widget uses, on your key. Nothing here is shown to visitors."
        >
          <Field
            label="Strictness for this test"
            hint="A temporary override. The bot's saved setting is not touched."
          >
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={strictness}
                onChange={(event) => setStrictness(event.target.value)}
              >
                <option value="strict">Strict</option>
                <option value="balanced">Balanced</option>
                <option value="permissive">Permissive</option>
              </Select>
            )}
          </Field>

          <div
            className="flex max-h-96 min-h-48 flex-col gap-3 overflow-y-auto rounded-[var(--radius-card)] border p-3"
            style={{ borderColor: 'var(--cn-border)' }}
            role="log"
            aria-live="polite"
            aria-label="Playground transcript"
          >
            {turns.length === 0 && (
              <p className="text-xs" style={{ color: 'var(--cn-fg-muted)' }}>
                {bot.stats.chunks === 0
                  ? 'This bot has nothing indexed yet. Add a source first, or it can only tell you it does not know.'
                  : 'Ask something your content covers, then check the panel on the right.'}
              </p>
            )}
            {turns.map((turn, index) => (
              <div
                key={`${String(index)}-${turn.role}`}
                className="flex flex-col gap-0.5"
                style={{ alignItems: turn.role === 'you' ? 'flex-end' : 'flex-start' }}
              >
                <span className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }}>
                  {turn.role === 'you' ? 'You' : bot.name}
                </span>
                <p
                  className="max-w-[85%] rounded-[var(--radius-card)] px-3 py-2 text-sm whitespace-pre-wrap"
                  style={{
                    background:
                      turn.role === 'you' ? 'var(--cn-accent-subtle)' : 'var(--cn-bg-subtle)',
                  }}
                >
                  {turn.text === '' && busy ? '…' : turn.text}
                </p>
              </div>
            ))}
          </div>

          {error !== null && <ErrorNote message={error} />}

          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const text = draft;
              setDraft('');
              void ask(text);
            }}
          >
            <div className="flex-1">
              <label htmlFor="cn-playground" className="sr-only">
                Message
              </label>
              <TextArea
                id="cn-playground"
                rows={2}
                value={draft}
                disabled={busy}
                placeholder="Ask your bot something…"
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    const text = draft;
                    setDraft('');
                    void ask(text);
                  }
                }}
              />
            </div>
            <Button type="submit" variant="primary" disabled={busy || draft.trim() === ''}>
              {busy ? 'Asking…' : 'Ask'}
            </Button>
          </form>
        </Card>
      </div>

      <aside className="flex flex-col gap-4">
        <Card title="Cited" description="What the answer actually pointed at.">
          {citations.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--cn-fg-muted)' }}>
              Nothing yet.
            </p>
          ) : (
            <ol className="flex flex-col gap-2 text-xs">
              {citations.map((citation, index) => (
                <li
                  key={`${String(index)}-${citation.url ?? ''}`}
                  className="flex flex-col gap-0.5"
                >
                  <span className="font-medium">
                    [{index + 1}] {citation.title ?? citation.url ?? 'Untitled'}
                  </span>
                  {citation.url !== null && (
                    <a
                      href={citation.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="truncate underline underline-offset-2"
                      style={{ color: 'var(--cn-accent)' }}
                    >
                      {citation.url}
                    </a>
                  )}
                  <span data-numeric style={{ color: 'var(--cn-fg-muted)' }}>
                    score {citation.score.toFixed(3)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card
          title="Why this answer"
          description="Every chunk retrieved, ranked. The ones below the line were considered and not used."
        >
          {retrieved.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--cn-fg-muted)' }}>
              Ask something to see the retrieval.
            </p>
          ) : (
            <ol className="flex flex-col gap-3 text-xs">
              {retrieved.map((chunk) => (
                <li key={chunk.chunkId} className="flex flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span data-numeric className="font-medium">
                      {chunk.score.toFixed(3)}
                    </span>
                    {chunk.authoritative && <Badge tone="accent">Q&amp;A</Badge>}
                    {citedIds.has(chunk.url ?? chunk.title) && <Badge tone="success">cited</Badge>}
                  </span>
                  <span className="font-medium">{chunk.title ?? 'Untitled'}</span>
                  <span className="line-clamp-3" style={{ color: 'var(--cn-fg-muted)' }}>
                    {chunk.content}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </aside>
    </div>
  );
}
