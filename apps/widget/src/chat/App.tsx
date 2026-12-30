/**
 * The chat panel. docs/08 § Features, docs/17 § Surfaces.
 *
 * Accessibility (docs/17 § UI definition of done, W1): the panel is a labelled dialog, the
 * transcript is an `aria-live="polite"` log, every control is a real button with a 32px+ hit
 * area, and Escape closes.
 */
import { attachmentSummary } from '@chatninja/shared/attachments';
import {
  acceptAttribute,
  pastedFiles,
  UploadQueue,
  type QueuedUpload,
} from '@chatninja/shared/attachments/browser';
import type { JSX } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';

import type { ChatMountOptions } from '../types';

import { fetchEvents, sendMessage, submitLead, visitorUploadApi, type SentAttachment } from './api';
import { SentFiles, UploadTray } from './attachments';
import { renderMarkdown } from './markdown';
import { mergeEvents, readMark, saveReadMark, type Turn } from './transcript';

/**
 * How often to ask for new messages. Fast only while someone is waiting in front of an open
 * panel for a person; the rest is background, on somebody else's website.
 */
const POLL_LIVE_MS = 3000;
const POLL_IDLE_MS = 15_000;

/** File links stop working after an hour, so a panel left open asks for new ones before that. */
const LINK_REFRESH_MS = 45 * 60_000;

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
  const [contactCaptured, setContactCaptured] = useState(false);
  /** Turn count when the contact form was sent, so its confirmation leaves once chat moves on. */
  const [leadSentAt, setLeadSentAt] = useState<number | null>(null);
  const [leadBusy, setLeadBusy] = useState(false);
  const [blocker, setBlocker] = useState<Blocker>({ kind: 'none' });

  const [uploads, setUploads] = useState<QueuedUpload[]>([]);

  const policy = config.uploads ?? null;
  const queue = useMemo(
    () =>
      policy === null
        ? null
        : new UploadQueue({
            policy,
            api: visitorUploadApi({ apiUrl: options.apiUrl, botId: options.botId, sid }),
            onChange: setUploads,
          }),
    [options, policy, sid],
  );

  const logRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const opened = useOpened(options.container);
  const busyRef = useRef(false);
  /** Bumped per turn, so a poll that overlapped one is discarded rather than merged twice. */
  const epoch = useRef(0);
  const lastSeq = useRef(0);
  const agentSeqs = useRef<number[]>([]);
  const hasFiles = useRef(false);
  const linksAt = useRef(Date.now());

  /*
   * Autoscroll, but only when the visitor is already at the bottom. Yanking the view down
   * while someone is reading an earlier message is the single most irritating thing a chat
   * widget does. `useLayoutEffect` so the measurement happens before paint.
   */
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log) return;
    const distance = log.scrollHeight - log.scrollTop - log.clientHeight;
    if (distance < 120) log.scrollTop = log.scrollHeight;
  }, [turns]);

  const updateUnread = useCallback(() => {
    if (!options.container.hidden) saveReadMark(window, options.botId, lastSeq.current);
    const seen = readMark(window, options.botId);
    options.onUnread(agentSeqs.current.filter((seq) => seq > seen).length);
  }, [options]);

  /** Reads the conversation again for its links only; `lastSeq` and unread stay as they are. */
  const refreshLinks = useCallback(async (): Promise<void> => {
    linksAt.current = Date.now();
    let since = 0;
    while (since < lastSeq.current) {
      const page = await fetchEvents({
        apiUrl: options.apiUrl,
        botId: options.botId,
        sid,
        since,
      });
      if (page === null) {
        // Offline: the next poll tries again.
        linksAt.current = 0;
        return;
      }
      const last = page.messages[page.messages.length - 1];
      if (!last) return;
      // Anything newer than `lastSeq` is left for the poll, which also counts it as unread.
      const known = page.messages.filter((message) => message.seq <= lastSeq.current);
      setTurns((current) => mergeEvents(current, known));
      since = last.seq;
    }
  }, [options, sid]);

  /*
   * Fetches what this browser has not seen: the whole transcript on mount, then only what is
   * newer than `lastSeq`. A failed request changes nothing, so after a network drop the next
   * one picks up exactly where the last success ended.
   */
  const sync = useCallback(async (): Promise<void> => {
    if (busyRef.current) return;
    if (hasFiles.current && Date.now() - linksAt.current > LINK_REFRESH_MS) await refreshLinks();
    const started = epoch.current;
    const since = lastSeq.current;
    const delta = await fetchEvents({
      apiUrl: options.apiUrl,
      botId: options.botId,
      sid,
      since,
    });
    if (delta === null || epoch.current !== started || lastSeq.current !== since) return;

    if (delta.contactCaptured) setContactCaptured(true);
    if (delta.messages.length === 0) return;

    lastSeq.current = delta.messages[delta.messages.length - 1]!.seq;
    if (delta.messages.some((message) => message.attachments.length > 0)) hasFiles.current = true;
    const replies = delta.messages.filter((message) => message.from === 'agent');
    agentSeqs.current.push(...replies.map((message) => message.seq));
    setTurns((current) => mergeEvents(current, delta.messages));
    updateUnread();
    if (since > 0) {
      for (const reply of replies) {
        options.onEvent('message:received', {
          from: 'agent',
          text: reply.text || attachmentSummary(reply.attachments),
        });
      }
    }
  }, [options, refreshLinks, sid, updateUnread]);

  useEffect(() => {
    let timer = 0;
    let stopped = false;
    const loop = async (): Promise<void> => {
      await sync();
      // Closed with nothing ever said: there is nothing that could arrive.
      if (stopped || (!opened && lastSeq.current === 0)) return;
      const live = opened && !document.hidden;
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
  }, [opened, sync, updateUnread]);

  const runTurn = useCallback(
    async (text: string, files: SentAttachment[], retryOf?: Turn) => {
      const trimmed = text.trim();
      if ((trimmed === '' && files.length === 0) || busyRef.current) return;

      setBlocker({ kind: 'none' });
      busyRef.current = true;
      epoch.current += 1;
      setBusy(true);
      // A retry keeps its id: if the first attempt did arrive, the server returns that one.
      const clientMsgId = retryOf?.clientMsgId ?? `${sid}-${String(Date.now())}`;
      setTurns((current) => [
        ...current.filter((turn) => turn.id !== retryOf?.id),
        {
          id: nextTurnId(),
          from: 'visitor',
          text: trimmed,
          attachments: files,
          clientMsgId,
          messageId: null,
          seq: null,
          failed: false,
        },
      ]);
      const patch = (update: Partial<Turn>): void => {
        setTurns((current) =>
          current.map((turn) => (turn.clientMsgId === clientMsgId ? { ...turn, ...update } : turn)),
        );
      };

      try {
        const result = await sendMessage({
          apiUrl: options.apiUrl,
          botId: options.botId,
          sid,
          message: trimmed,
          attachmentIds: files.map((file) => file.id),
          clientMsgId,
          channel: 'widget',
          pageUrl: window.location.href,
        });
        if (result.ok) {
          patch({ messageId: result.messageId, seq: result.seq });
        } else {
          patch({ failed: true });
          // A rate limit passes on its own, so it is explained rather than shown as a failure.
          setBlocker(
            result.code === 'rate_limited'
              ? { kind: 'challenge' }
              : { kind: 'error', message: result.message },
          );
        }
      } catch {
        patch({ failed: true });
        setBlocker({ kind: 'error', message: 'Could not send that. Please try again.' });
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [options, sid],
  );

  const onLead = useCallback(
    (fields: Record<string, string>) => {
      setLeadBusy(true);
      void submitLead({
        apiUrl: options.apiUrl,
        botId: options.botId,
        sid,
        source: 'handoff',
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
    [options, sid, turns.length],
  );

  const uploading = uploads.some((item) => item.status === 'uploading');
  const canSend =
    !uploading && (draft.trim() !== '' || uploads.some((item) => item.status === 'ready'));

  /** Sends the draft, or keeps it when a turn is still running: typed text is never dropped. */
  const submitDraft = (): void => {
    if (busyRef.current || !canSend) return;
    const files = (queue?.take() ?? []).map(({ previewUrl, ...file }) => ({
      ...file,
      url: previewUrl,
    }));
    setDraft('');
    if (composerRef.current) composerRef.current.style.height = 'auto';
    void runTurn(draft, files);
  };

  const attach = (files: File[]): void => {
    if (!queue || files.length === 0) return;
    const problem = queue.add(files);
    setBlocker(problem === null ? { kind: 'none' } : { kind: 'error', message: problem });
  };

  const started = turns.length > 0;
  // The form is for reaching the visitor later; once someone has replied it is only in the way.
  const askContact =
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
          <p class="cn-subtitle">A person will reply</p>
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

      <div
        class="cn-log"
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-label="Conversation"
        onLoadCapture={(event) => {
          // A picture gets its height only now. Stay at the bottom if that is where we were.
          const log = logRef.current;
          const image = event.target;
          if (!log || !(image instanceof HTMLImageElement)) return;
          const distance = log.scrollHeight - log.scrollTop - log.clientHeight;
          if (distance - image.clientHeight < 120) log.scrollTop = log.scrollHeight;
        }}
      >
        {config.welcome !== '' && (
          <div class="cn-row" data-from="ai">
            <div class="cn-bubble">{renderMarkdown(config.welcome)}</div>
          </div>
        )}

        {turns.map((turn) => (
          <div class="cn-row" data-from={turn.from} key={turn.id}>
            {turn.text !== '' && <div class="cn-bubble">{renderMarkdown(turn.text)}</div>}
            <SentFiles files={turn.attachments} />
            {turn.failed && (
              <button
                type="button"
                class="cn-retry"
                disabled={busy}
                onClick={() => void runTurn(turn.text, turn.attachments, turn)}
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

      {blocker.kind === 'error' && <p class="cn-error">{blocker.message}</p>}

      <UploadTray
        items={uploads}
        onRetry={(key) => queue?.retry(key)}
        onRemove={(key) => queue?.remove(key)}
      />

      <form
        class="cn-composer"
        onSubmit={(event) => {
          event.preventDefault();
          submitDraft();
        }}
      >
        {policy !== null && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              hidden
              multiple
              accept={acceptAttribute(policy)}
              onChange={(event) => {
                const input = event.target as HTMLInputElement;
                attach([...(input.files ?? [])]);
                // Cleared, so choosing the same file again still counts as a change.
                input.value = '';
                composerRef.current?.focus();
              }}
            />
            <button
              type="button"
              class="cn-icon-button cn-attach"
              aria-label="Attach files"
              onClick={() => fileInputRef.current?.click()}
            >
              📎
            </button>
          </>
        )}
        <label class="cn-status" for="cn-composer">
          Message
        </label>
        <textarea
          id="cn-composer"
          ref={composerRef}
          class="cn-input"
          rows={1}
          placeholder="Write a message…"
          value={draft}
          onInput={(event) => {
            const element = event.target as HTMLTextAreaElement;
            setDraft(element.value);
            // Grow with the content, up to the CSS max-height (docs/17 § Surfaces).
            element.style.height = 'auto';
            element.style.height = `${String(Math.min(element.scrollHeight, 120))}px`;
          }}
          onPaste={(event) => {
            const files = pastedFiles(event.clipboardData);
            if (queue === null || files.length === 0) return;
            event.preventDefault();
            attach(files);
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
          disabled={busy || !canSend}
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
