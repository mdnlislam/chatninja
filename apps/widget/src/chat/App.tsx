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

import {
  fetchEvents,
  frameString,
  sendFeedback,
  sendMessage,
  submitLead,
  type Citation,
} from './api';
import { renderMarkdown, safeHref } from './markdown';
import { mergeEvents, readMark, saveReadMark, type Turn } from './transcript';

/**
 * How often to ask for new messages. Fast only while someone is waiting in front of an open
 * panel for a person; the rest is background, on somebody else's website.
 */
const POLL_LIVE_MS = 3000;
const POLL_IDLE_MS = 15_000;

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

/** Whether the launcher has the panel open. The loader owns that and says so with `hidden`. */
function useOpened(container: HTMLElement): boolean {
  const [opened, setOpened] = useState(!container.hidden);
  useEffect(() => {
    const update = (): void => setOpened(!container.hidden);
    const observer = new MutationObserver(update);
    observer.observe(container, { attributes: true, attributeFilter: ['hidden'] });
    update();
    return () => observer.disconnect();
  }, [container]);
  return opened;
}

export function App(props: { options: ChatMountOptions; sid: string }): JSX.Element {
  const { options, sid } = props;
  const { config } = options;

  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  /** A person, not the AI, answers: the AI is off for this bot, or the chat was handed over. */
  const [human, setHuman] = useState(!config.aiEnabled);
  const [contactCaptured, setContactCaptured] = useState(false);
  /** Turn count when the contact form was sent, so its confirmation leaves once chat moves on. */
  const [leadSentAt, setLeadSentAt] = useState<number | null>(null);
  const [leadBusy, setLeadBusy] = useState(false);
  const [blocker, setBlocker] = useState<Blocker>({ kind: 'none' });

  const logRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const opened = useOpened(options.container);
  const busyRef = useRef(false);
  /** Bumped per turn, so a poll that overlapped one is discarded rather than merged twice. */
  const epoch = useRef(0);
  const lastSeq = useRef(0);
  const agentSeqs = useRef<number[]>([]);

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

  const updateUnread = useCallback(() => {
    if (!options.container.hidden) saveReadMark(window, options.botId, lastSeq.current);
    const seen = readMark(window, options.botId);
    options.onUnread(agentSeqs.current.filter((seq) => seq > seen).length);
  }, [options]);

  /*
   * Fetches what this browser has not seen: the whole transcript on mount, then only what is
   * newer than `lastSeq`. A failed request changes nothing, so after a network drop the next
   * one picks up exactly where the last success ended.
   */
  const sync = useCallback(async (): Promise<void> => {
    if (busyRef.current) return;
    const started = epoch.current;
    const since = lastSeq.current;
    const delta = await fetchEvents({
      apiUrl: options.apiUrl,
      botId: options.botId,
      sid,
      since,
    });
    if (delta === null || epoch.current !== started || lastSeq.current !== since) return;

    setHuman(delta.human);
    if (delta.contactCaptured) setContactCaptured(true);
    if (delta.messages.length === 0) return;

    lastSeq.current = delta.messages[delta.messages.length - 1]!.seq;
    const replies = delta.messages.filter((message) => message.from === 'agent');
    agentSeqs.current.push(...replies.map((message) => message.seq));
    setTurns((current) => mergeEvents(current, delta.messages));
    updateUnread();
    if (since > 0) {
      for (const reply of replies) {
        options.onEvent('message:received', { from: 'agent', text: reply.text });
      }
    }
  }, [options, sid, updateUnread]);

  useEffect(() => {
    let timer = 0;
    let stopped = false;
    const loop = async (): Promise<void> => {
      await sync();
      // Closed with nothing ever said: there is nothing that could arrive.
      if (stopped || (!opened && lastSeq.current === 0)) return;
      const live = opened && human && !document.hidden;
      timer = window.setTimeout(() => void loop(), live ? POLL_LIVE_MS : POLL_IDLE_MS);
    };
    const onVisible = (): void => {
      if (!document.hidden) void sync();
    };
    updateUnread();
    void loop();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [opened, human, sync, updateUnread]);

  const runTurn = useCallback(
    async (text: string, retryOf?: Turn) => {
      const trimmed = text.trim();
      if (trimmed === '' || busyRef.current) return;

      setBlocker({ kind: 'none' });
      busyRef.current = true;
      epoch.current += 1;
      setBusy(true);
      // A retry keeps its id: if the first attempt did arrive, the server returns that one.
      const clientMsgId = retryOf?.clientMsgId ?? `${sid}-${String(Date.now())}`;
      const blank = {
        citations: [],
        messageId: null,
        seq: null,
        feedback: null,
        failed: false,
      };
      const answerId = nextTurnId();
      setTurns((current) => [
        ...current.filter((turn) => turn.id !== retryOf?.id),
        {
          ...blank,
          id: nextTurnId(),
          from: 'visitor',
          text: trimmed,
          clientMsgId,
          streaming: false,
        },
        { ...blank, id: answerId, from: 'ai', text: '', clientMsgId: null, streaming: true },
      ]);
      const markFailed = (): void => {
        setTurns((current) =>
          current.map((turn) =>
            turn.clientMsgId === clientMsgId ? { ...turn, failed: true } : turn,
          ),
        );
      };

      const patch = (update: Partial<Turn>): void => {
        setTurns((current) =>
          current.map((turn) => (turn.id === answerId ? { ...turn, ...update } : turn)),
        );
      };

      let answered = false;
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        for await (const frame of sendMessage({
          apiUrl: options.apiUrl,
          botId: options.botId,
          sid,
          message: trimmed,
          clientMsgId,
          channel: 'widget',
          pageUrl: window.location.href,
          signal: controller.signal,
        })) {
          if (frame.event === 'token') {
            answered = true;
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
            setHuman(true);
            options.onEvent('handoff:requested', { reason: frame.data['reason'] });
          } else if (frame.event === 'done') {
            patch({ streaming: false, messageId: frameString(frame.data, 'messageId') });
            if (answered) options.onEvent('message:received');
          } else if (frame.event === 'error') {
            const code = frameString(frame.data, 'code', 'error');
            const message = frameString(frame.data, 'message', 'Something went wrong.');
            if (frame.data['unsent'] === true) markFailed();
            // A rate limit is answerable — the visitor completes a challenge and retries —
            // so it gets its own state rather than an error the visitor can only stare at.
            setBlocker(
              code === 'rate_limited' ? { kind: 'challenge' } : { kind: 'error', message },
            );
            patch({ streaming: false });
          }
        }
      } catch {
        markFailed();
        setBlocker({ kind: 'error', message: 'Could not send that. Please try again.' });
      } finally {
        patch({ streaming: false });
        setTurns((current) => current.filter((turn) => turn.from !== 'ai' || turn.text !== ''));
        busyRef.current = false;
        setBusy(false);
        abortRef.current = null;
      }
    },
    [options, sid],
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
        source: human ? 'handoff' : 'form',
        fields,
      }).then((ok) => {
        setLeadBusy(false);
        if (ok) {
          setContactCaptured(true);
          setLeadSentAt(turns.length);
          options.onEvent('lead:submitted', fields);
        } else {
          setBlocker({ kind: 'error', message: 'Could not send that. Please try again.' });
        }
      });
    },
    [human, options, sid, turns.length],
  );

  /** Sends the draft, or keeps it when a turn is still running: typed text is never dropped. */
  const submitDraft = (): void => {
    if (busyRef.current || draft.trim() === '') return;
    setDraft('');
    if (composerRef.current) composerRef.current.style.height = 'auto';
    void runTurn(draft);
  };

  const started = turns.length > 0;
  const streamingNow = !human && turns.some((turn) => turn.streaming);
  // The form is for reaching the visitor later; once someone has replied it is only in the way.
  const askContact =
    human &&
    started &&
    config.contactFormEnabled &&
    !contactCaptured &&
    !turns.some((turn) => turn.from === 'agent');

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
          <p class="cn-subtitle">{human ? 'A person will reply' : 'Usually replies instantly'}</p>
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

        {turns
          // Nobody is "typing" when the reply comes from a person who has yet to see it.
          .filter((turn) => !(human && turn.streaming && turn.text === ''))
          .map((turn) => (
            <div class="cn-row" data-from={turn.from} key={turn.id}>
              <div class="cn-bubble">
                {turn.from === 'agent' && config.aiEnabled && <p class="cn-author">Support team</p>}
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
              {turn.failed && (
                <button
                  type="button"
                  class="cn-retry"
                  disabled={busy}
                  onClick={() => void runTurn(turn.text, turn)}
                >
                  Not sent. Retry
                </button>
              )}
            </div>
          ))}

        {/* docs/10 § Behavior step 3: the handoff card, shown once. */}
        {askContact && (
          <LeadForm
            title="A person will take it from here"
            hint={`Someone will reply within ${config.replyPromise}. Leave your email so they can reach you.`}
            submitLabel="Send"
            busy={leadBusy}
            onSubmit={onLead}
          />
        )}
        {leadSentAt !== null && turns.length <= leadSentAt && (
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
          submitDraft();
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
          placeholder={human ? 'Write a message…' : 'Ask a question…'}
          value={draft}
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
              submitDraft();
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
