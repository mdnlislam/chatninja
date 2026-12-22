/**
 * The chat panel. docs/08 § Features, docs/17 § Surfaces.
 *
 * One component, because the state is one state machine — a turn is either idle, streaming,
 * handed off, or blocked by a challenge, and splitting that across components would mean
 * lifting all of it anyway.
 *
 * Accessibility (docs/17 § UI definition of done, W1): the panel is a labelled dialog, the
 * transcript is an `aria-live="polite"` log so a screen reader hears the answer as it
 * arrives rather than character by character, every control is a real button with a 32px+
 * hit area, and Escape closes. The visually-hidden status line carries the states that have
 * no text of their own ("Answering…").
 */
import type { JSX } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import type { ChatMountOptions } from '../types';

import { frameString, sendFeedback, sendMessage, submitLead, type Citation } from './api';
import { renderMarkdown, safeHref } from './markdown';

interface Turn {
  id: string;
  from: 'visitor' | 'ai';
  text: string;
  citations: Citation[];
  messageId: string | null;
  feedback: 'up' | 'down' | null;
  streaming: boolean;
}

type Blocker = { kind: 'none' } | { kind: 'challenge' } | { kind: 'error'; message: string };

let turnCounter = 0;
const nextTurnId = (): string => `t${String(++turnCounter)}-${String(Date.now())}`;

function LeadForm(props: {
  title: string;
  hint: string;
  submitLabel: string;
  busy: boolean;
  onSubmit: (fields: Record<string, string>) => void;
}): JSX.Element {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');

  return (
    <form
      class="cn-card"
      onSubmit={(event) => {
        event.preventDefault();
        const fields: Record<string, string> = { email };
        if (name.trim() !== '') fields['name'] = name.trim();
        if (message.trim() !== '') fields['message'] = message.trim();
        props.onSubmit(fields);
      }}
    >
      <h3>{props.title}</h3>
      <p>{props.hint}</p>
      <div class="cn-field">
        <label for="cn-lead-name">Name</label>
        <input
          id="cn-lead-name"
          class="cn-input"
          autoComplete="name"
          value={name}
          onInput={(event) => setName((event.target as HTMLInputElement).value)}
        />
      </div>
      <div class="cn-field">
        <label for="cn-lead-email">Email</label>
        <input
          id="cn-lead-email"
          class="cn-input"
          type="email"
          required
          autoComplete="email"
          value={email}
          onInput={(event) => setEmail((event.target as HTMLInputElement).value)}
        />
      </div>
      <div class="cn-field">
        <label for="cn-lead-message">Anything else?</label>
        <textarea
          id="cn-lead-message"
          class="cn-input"
          rows={2}
          value={message}
          onInput={(event) => setMessage((event.target as HTMLTextAreaElement).value)}
        />
      </div>
      <button class="cn-button" type="submit" disabled={props.busy}>
        {props.busy ? 'Sending…' : props.submitLabel}
      </button>
    </form>
  );
}

export function App(props: { options: ChatMountOptions; sid: string }): JSX.Element {
  const { options, sid } = props;
  const { config } = options;

  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [handedOff, setHandedOff] = useState(false);
  const [leadSent, setLeadSent] = useState(false);
  const [leadBusy, setLeadBusy] = useState(false);
  const [blocker, setBlocker] = useState<Blocker>({ kind: 'none' });

  const logRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  /*
   * Autoscroll, but only when the visitor is already at the bottom. Yanking the view down
   * while someone is reading an earlier answer is the single most irritating thing a chat
   * widget does. `useLayoutEffect` so the measurement happens before paint.
   */
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log) return;
    const distance = log.scrollHeight - log.scrollTop - log.clientHeight;
    if (distance < 120) log.scrollTop = log.scrollHeight;
  }, [turns]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const runTurn = useCallback(
    async (text: string, turnstileToken?: string) => {
      const trimmed = text.trim();
      if (trimmed === '' || busy) return;

      setBlocker({ kind: 'none' });
      setBusy(true);
      const answerId = nextTurnId();
      setTurns((current) => [
        ...current,
        {
          id: nextTurnId(),
          from: 'visitor',
          text: trimmed,
          citations: [],
          messageId: null,
          feedback: null,
          streaming: false,
        },
        {
          id: answerId,
          from: 'ai',
          text: '',
          citations: [],
          messageId: null,
          feedback: null,
          streaming: true,
        },
      ]);

      const patch = (update: Partial<Turn>): void => {
        setTurns((current) =>
          current.map((turn) => (turn.id === answerId ? { ...turn, ...update } : turn)),
        );
      };

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        for await (const frame of sendMessage({
          apiUrl: options.apiUrl,
          botId: options.botId,
          sid,
          message: trimmed,
          clientMsgId: `${sid}-${String(Date.now())}`,
          channel: 'widget',
          pageUrl: window.location.href,
          signal: controller.signal,
          ...(turnstileToken === undefined ? {} : { turnstileToken }),
        })) {
          if (frame.event === 'token') {
            const chunk = frameString(frame.data, 'text');
            setTurns((current) =>
              current.map((turn) =>
                turn.id === answerId ? { ...turn, text: turn.text + chunk } : turn,
              ),
            );
          } else if (frame.event === 'replace') {
            patch({ text: frameString(frame.data, 'text') });
          } else if (frame.event === 'citations') {
            patch({ citations: (frame.data['citations'] ?? []) as Citation[] });
          } else if (frame.event === 'handoff') {
            setHandedOff(true);
            options.onEvent('handoff:requested', { reason: frame.data['reason'] });
          } else if (frame.event === 'done') {
            patch({ streaming: false, messageId: frameString(frame.data, 'messageId') });
            options.onEvent('message:received');
          } else if (frame.event === 'error') {
            const code = frameString(frame.data, 'code', 'error');
            const message = frameString(frame.data, 'message', 'Something went wrong.');
            // A rate limit is answerable — the visitor completes a challenge and retries —
            // so it gets its own state rather than an error the visitor can only stare at.
            setBlocker(
              code === 'rate_limited' ? { kind: 'challenge' } : { kind: 'error', message },
            );
            patch({ streaming: false });
          }
        }
      } catch {
        setBlocker({ kind: 'error', message: 'Could not reach the assistant. Please try again.' });
      } finally {
        patch({ streaming: false });
        setBusy(false);
        abortRef.current = null;
      }

      setTurns((current) => current.filter((turn) => turn.from !== 'ai' || turn.text !== ''));
    },
    [busy, options, sid],
  );

  const onVote = useCallback(
    (turn: Turn, vote: 'up' | 'down') => {
      if (turn.messageId === null || turn.messageId === '') return;
      const next = turn.feedback === vote ? null : vote;
      setTurns((current) =>
        current.map((row) => (row.id === turn.id ? { ...row, feedback: next } : row)),
      );
      void sendFeedback({
        apiUrl: options.apiUrl,
        botId: options.botId,
        messageId: turn.messageId,
        feedback: next,
      });
    },
    [options],
  );

  const onLead = useCallback(
    (fields: Record<string, string>) => {
      setLeadBusy(true);
      void submitLead({
        apiUrl: options.apiUrl,
        botId: options.botId,
        sid,
        source: handedOff ? 'handoff' : 'form',
        fields,
      }).then((ok) => {
        setLeadBusy(false);
        if (ok) {
          setLeadSent(true);
          options.onEvent('lead:submitted', fields);
        } else {
          setBlocker({ kind: 'error', message: 'Could not send that. Please try again.' });
        }
      });
    },
    [handedOff, options, sid],
  );

  const started = turns.length > 0;
  const streamingNow = turns.some((turn) => turn.streaming);

  return (
    <div class="cn-panel" data-position={config.theme.position}>
      <div class="cn-header">
        {config.persona.avatarUrl === '' ? (
          <div class="cn-avatar" aria-hidden="true" />
        ) : (
          <img class="cn-avatar" src={config.persona.avatarUrl} alt="" />
        )}
        <div>
          <p class="cn-title">{config.persona.name === '' ? config.name : config.persona.name}</p>
          <p class="cn-subtitle">
            {handedOff ? 'A person will reply' : 'Usually replies instantly'}
          </p>
        </div>
        <div class="cn-header-spacer" />
        <button
          type="button"
          class="cn-icon-button"
          aria-label="Close chat"
          onClick={() => options.onClose()}
        >
          ✕
        </button>
      </div>

      <div class="cn-log" ref={logRef} role="log" aria-live="polite" aria-label="Conversation">
        {config.welcome !== '' && (
          <div class="cn-row" data-from="ai">
            <div class="cn-bubble">{renderMarkdown(config.welcome)}</div>
          </div>
        )}

        {!started && config.suggested.length > 0 && (
          <div class="cn-chips">
            {config.suggested.map((question) => (
              <button
                key={question}
                type="button"
                class="cn-chip"
                onClick={() => void runTurn(question)}
              >
                {question}
              </button>
            ))}
          </div>
        )}

        {turns.map((turn) => (
          <div class="cn-row" data-from={turn.from} key={turn.id}>
            <div class="cn-bubble">
              {turn.text === '' && turn.streaming ? (
                <span class="cn-typing" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
              ) : (
                <>
                  {renderMarkdown(turn.text)}
                  {turn.streaming && <span class="cn-caret" aria-hidden="true" />}
                </>
              )}

              {turn.from === 'ai' && !turn.streaming && turn.citations.length > 0 && (
                <details class="cn-citations">
                  <summary>Sources ({turn.citations.length})</summary>
                  <ol>
                    {turn.citations.map((citation) => (
                      <li key={citation.chunkId}>
                        {citation.url === null ? (
                          (citation.title ?? citation.snippet.slice(0, 80))
                        ) : (
                          <a
                            href={safeHref(citation.url) ?? undefined}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                          >
                            {citation.title ?? citation.url}
                          </a>
                        )}
                      </li>
                    ))}
                  </ol>
                </details>
              )}

              {turn.from === 'ai' && !turn.streaming && turn.messageId !== null && (
                <div class="cn-feedback">
                  <button
                    type="button"
                    aria-label="This answer helped"
                    aria-pressed={turn.feedback === 'up'}
                    onClick={() => onVote(turn, 'up')}
                  >
                    👍
                  </button>
                  <button
                    type="button"
                    aria-label="This answer did not help"
                    aria-pressed={turn.feedback === 'down'}
                    onClick={() => onVote(turn, 'down')}
                  >
                    👎
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}

        {/* docs/10 § Behavior step 3: the handoff card, shown once. */}
        {handedOff && config.contactFormEnabled && !leadSent && (
          <LeadForm
            title="A person will take it from here"
            hint={`Someone will reply within ${config.replyPromise}. Leave your email so they can reach you.`}
            submitLabel="Send"
            busy={leadBusy}
            onSubmit={onLead}
          />
        )}
        {leadSent && (
          <div class="cn-card">
            <h3>Thanks — we have your details</h3>
            <p>{`Someone will be in touch within ${config.replyPromise}.`}</p>
          </div>
        )}

        {blocker.kind === 'challenge' && (
          <div class="cn-card">
            <h3>One moment</h3>
            <p>That is a lot of messages in a short time. Wait a few seconds and send it again.</p>
          </div>
        )}
      </div>

      <p class="cn-status" role="status" aria-live="polite">
        {streamingNow ? 'Answering' : ''}
      </p>

      {blocker.kind === 'error' && <p class="cn-error">{blocker.message}</p>}

      <form
        class="cn-composer"
        onSubmit={(event) => {
          event.preventDefault();
          const text = draft;
          setDraft('');
          void runTurn(text);
        }}
      >
        <label class="cn-status" for="cn-composer">
          Message
        </label>
        <textarea
          id="cn-composer"
          ref={composerRef}
          class="cn-input"
          rows={1}
          placeholder={handedOff ? 'Add anything else…' : 'Ask a question…'}
          value={draft}
          disabled={busy}
          onInput={(event) => {
            const element = event.target as HTMLTextAreaElement;
            setDraft(element.value);
            // Grow with the content, up to the CSS max-height (docs/17 § Surfaces).
            element.style.height = 'auto';
            element.style.height = `${String(Math.min(element.scrollHeight, 120))}px`;
          }}
          onKeyDown={(event) => {
            // Enter sends; Shift+Enter is a newline. IME composition must not send.
            if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
              event.preventDefault();
              const text = draft;
              setDraft('');
              void runTurn(text);
            }
          }}
        />
        <button
          type="submit"
          class="cn-button cn-send"
          aria-label="Send message"
          disabled={busy || draft.trim() === ''}
        >
          ↑
        </button>
      </form>

      {config.badgeVisible && (
        <p class="cn-badge">
          <a href="https://chatninja.ai" target="_blank" rel="noopener noreferrer">
            Powered by Chat Ninja
          </a>
        </p>
      )}
    </div>
  );
}
