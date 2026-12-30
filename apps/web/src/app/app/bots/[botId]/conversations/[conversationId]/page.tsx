'use client';

/**
 * One conversation, live. docs/12 § Inbox UI: read it, reply to it, close it.
 *
 * Sending is optimistic: the reply shows immediately and is confirmed by the server's copy.
 * If the request fails the text stays on screen with a Retry that reuses the same
 * `clientMsgId`, so a reply that did arrive is never stored twice.
 */
import type { AttachmentInfo, UploadPolicy } from '@chatninja/shared/attachments';
import {
  acceptAttribute,
  pastedFiles,
  UploadError,
  UploadQueue,
  type QueuedUpload,
  type ReadyAttachment,
  type UploadTicket,
} from '@chatninja/shared/attachments/browser';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { SentFiles, UploadTray } from '@/components/Attachments';
import { useBot } from '@/components/BotWorkspace';
import { Badge, Button, ErrorNote, Loading, TextArea, useToast } from '@/components/ui';
import { ApiError, apiFetch } from '@/lib/api/client';
import { usePolling } from '@/lib/api/useApi';
import { STATE_LABEL, STATE_TONE } from '@/lib/bots/conversationState';
import { mergeMessages } from '@/lib/bots/transcript';
import type { ConversationDetail, TranscriptMessage } from '@/lib/bots/types';

const REFRESH_MS = 2500;
const SPEAKER = { visitor: 'Visitor', ai: 'Bot', agent: 'You / team', system: 'System' } as const;

interface Outgoing {
  clientMsgId: string;
  content: string;
  attachments: ReadyAttachment[];
  failed: boolean;
}

/** Our half of an upload. A 400 is about the file itself, so it is not worth retrying. */
async function uploadCall<T>(path: string, body: unknown): Promise<T> {
  try {
    return await apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) });
  } catch (cause) {
    if (cause instanceof ApiError) throw new UploadError(cause.message, cause.status !== 400);
    throw cause;
  }
}

function createQueue(
  path: string,
  policy: UploadPolicy,
  onChange: (items: QueuedUpload[]) => void,
): UploadQueue {
  return new UploadQueue({
    policy,
    onChange,
    api: {
      createTicket: (file) => uploadCall<UploadTicket>(`${path}/uploads`, file),
      complete: async (attachmentId) =>
        (await uploadCall<{ attachment: AttachmentInfo }>(`${path}/uploads/${attachmentId}`, {}))
          .attachment,
    },
  });
}

export default function ConversationPage() {
  const { conversationId } = useParams<{ conversationId: string }>();
  // Keyed, so moving to another conversation starts from a clean thread and draft.
  return <Thread key={conversationId} conversationId={conversationId} />;
}

function Thread({ conversationId }: { conversationId: string }) {
  const { bot } = useBot();
  const toast = useToast();
  const path = `/api/v1/bots/${bot.id}/conversations/${conversationId}`;

  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [messages, setMessages] = useState<TranscriptMessage[]>([]);
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
  const [draft, setDraft] = useState('');
  const [uploads, setUploads] = useState<QueuedUpload[]>([]);
  const [error, setError] = useState<string | null>(null);

  const lastSeq = useRef(0);
  const syncing = useRef(false);
  const logRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const queue = useRef<UploadQueue | null>(null);
  const atBottom = useRef(true);

  const sync = useCallback(async (): Promise<void> => {
    if (syncing.current) return;
    syncing.current = true;
    try {
      const result = await apiFetch<{
        conversation: ConversationDetail;
        messages: TranscriptMessage[];
      }>(`${path}?since=${String(lastSeq.current)}`);
      lastSeq.current = Math.max(lastSeq.current, ...result.messages.map((row) => row.seq));
      setDetail(result.conversation);
      if (result.messages.length > 0) {
        setMessages((current) => mergeMessages(current, result.messages));
      }
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load this conversation');
    } finally {
      syncing.current = false;
    }
  }, [path]);

  useEffect(() => {
    void sync();
  }, [sync]);
  usePolling(() => void sync(), REFRESH_MS);

  // Read means a person is actually looking, not that a background tab polled.
  const unread = detail?.unread ?? 0;
  useEffect(() => {
    if (unread === 0) return;
    const markRead = (): void => {
      if (document.hidden) return;
      void apiFetch(path, { method: 'PATCH', body: JSON.stringify({ read: true }) }).catch(
        // A read-only role may not write; the count simply stays.
        () => undefined,
      );
    };
    markRead();
    document.addEventListener('visibilitychange', markRead);
    return () => document.removeEventListener('visibilitychange', markRead);
  }, [path, unread]);

  // Follow new messages only while already at the bottom, so reading back is not interrupted.
  useLayoutEffect(() => {
    const log = logRef.current;
    if (log && atBottom.current) log.scrollTop = log.scrollHeight;
  }, [messages, outgoing]);

  async function deliver(item: Outgoing): Promise<void> {
    try {
      const { message } = await apiFetch<{
        message: { id: string; seq: number; createdAt: string };
      }>(`${path}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: item.content,
          attachmentIds: item.attachments.map((file) => file.id),
          clientMsgId: item.clientMsgId,
        }),
      });
      setMessages((current) =>
        mergeMessages(current, [
          { ...message, from: 'agent', content: item.content, attachments: item.attachments },
        ]),
      );
      setOutgoing((current) => current.filter((row) => row.clientMsgId !== item.clientMsgId));
      void sync();
    } catch (cause) {
      setOutgoing((current) =>
        current.map((row) =>
          row.clientMsgId === item.clientMsgId ? { ...row, failed: true } : row,
        ),
      );
      toast(cause instanceof Error ? cause.message : 'Could not send that', 'error');
    }
  }

  const canSend =
    !uploads.some((item) => item.status === 'uploading') &&
    (draft.trim() !== '' || uploads.some((item) => item.status === 'ready'));

  function attach(files: File[]): void {
    const policy = detail?.uploads;
    if (!policy || files.length === 0) return;
    queue.current ??= createQueue(path, policy, setUploads);
    const problem = queue.current.add(files);
    if (problem !== null) toast(problem, 'error');
  }

  function send(): void {
    if (!canSend) return;
    const item = {
      clientMsgId: crypto.randomUUID(),
      content: draft.trim(),
      attachments: queue.current?.take() ?? [],
      failed: false,
    };
    atBottom.current = true;
    setDraft('');
    setOutgoing((current) => [...current, item]);
    void deliver(item);
  }

  function retry(item: Outgoing): void {
    setOutgoing((current) =>
      current.map((row) =>
        row.clientMsgId === item.clientMsgId ? { ...row, failed: false } : row,
      ),
    );
    void deliver(item);
  }

  async function setState(state: 'open' | 'closed'): Promise<void> {
    try {
      await apiFetch(path, { method: 'PATCH', body: JSON.stringify({ state }) });
      toast(state === 'closed' ? 'Conversation closed' : 'Conversation reopened');
      await sync();
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : 'Could not update that', 'error');
    }
  }

  if (detail === null) {
    return error === null ? (
      <Loading label="Loading conversation" />
    ) : (
      <ErrorNote message={error} />
    );
  }

  const visitor = detail.contact.name ?? detail.contact.email ?? 'Visitor';

  return (
    <section
      aria-label={`Conversation with ${visitor}`}
      className="flex h-[min(44rem,calc(100dvh-12rem))] min-h-96 flex-col rounded-[var(--radius-surface)] border"
      style={{ borderColor: 'var(--cn-border)', background: 'var(--cn-bg)' }}
    >
      <header
        className="flex items-start justify-between gap-3 border-b p-4"
        style={{ borderColor: 'var(--cn-border)' }}
      >
        <div className="flex min-w-0 flex-col gap-1">
          <Link
            href={`/app/bots/${bot.id}/conversations`}
            className="text-2xs md:hidden"
            style={{ color: 'var(--cn-fg-muted)' }}
          >
            ← All conversations
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-medium break-words">{visitor}</h2>
            <Badge tone={STATE_TONE[detail.state]}>{STATE_LABEL[detail.state]}</Badge>
          </div>
          <p className="text-2xs break-all" style={{ color: 'var(--cn-fg-muted)' }}>
            {[detail.contact.email, detail.pageUrl].filter(Boolean).join(' · ') || detail.channel}
          </p>
        </div>
        <Button
          className="shrink-0"
          onClick={() => void setState(detail.state === 'closed' ? 'open' : 'closed')}
        >
          {detail.state === 'closed' ? 'Reopen' : 'Close'}
        </Button>
      </header>

      <div
        ref={logRef}
        role="log"
        aria-label="Messages"
        tabIndex={0}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4"
        onScroll={(event) => {
          const log = event.currentTarget;
          atBottom.current = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
        }}
        onLoadCapture={(event) => {
          // A picture gets its height only now; without this it would load out of sight.
          const log = event.currentTarget;
          if (atBottom.current) log.scrollTop = log.scrollHeight;
        }}
      >
        {messages.map((message) => (
          <MessageRow key={message.id} message={message} uploadsPath={`${path}/uploads`} />
        ))}
        {outgoing.map((item) => (
          <div key={item.clientMsgId} className="flex flex-col items-end gap-1">
            {item.content !== '' && (
              <p
                className="max-w-[85%] rounded-[var(--radius-card)] px-3 py-2 text-sm break-words whitespace-pre-wrap"
                style={{ background: 'var(--cn-accent)', color: 'var(--cn-accent-contrast)' }}
              >
                {item.content}
              </p>
            )}
            <SentFiles files={item.attachments} hrefFor={(file) => file.previewUrl ?? undefined} />
            {item.failed ? (
              <span
                className="flex items-center gap-2 text-2xs"
                style={{ color: 'var(--cn-danger-text)' }}
              >
                Not sent
                <Button onClick={() => retry(item)}>Retry</Button>
              </span>
            ) : (
              <span className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }}>
                Sending…
              </span>
            )}
          </div>
        ))}
      </div>

      {error !== null && (
        <div className="px-4 pb-2">
          <ErrorNote message={error} />
        </div>
      )}

      <form
        className="flex flex-col gap-2 border-t p-4"
        style={{ borderColor: 'var(--cn-border)' }}
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <UploadTray
          items={uploads}
          onRetry={(key) => queue.current?.retry(key)}
          onRemove={(key) => queue.current?.remove(key)}
        />
        <div className="flex items-end gap-2">
          {detail.uploads !== null && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                hidden
                multiple
                accept={acceptAttribute(detail.uploads)}
                onChange={(event) => {
                  attach([...(event.target.files ?? [])]);
                  // Cleared, so choosing the same file again still counts as a change.
                  event.target.value = '';
                }}
              />
              <Button aria-label="Attach files" onClick={() => fileInputRef.current?.click()}>
                📎
              </Button>
            </>
          )}
          <TextArea
            aria-label="Reply"
            placeholder="Write a reply…"
            rows={2}
            maxLength={4000}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onPaste={(event) => {
              const files = pastedFiles(event.clipboardData);
              if (detail.uploads === null || files.length === 0) return;
              event.preventDefault();
              attach(files);
            }}
            onKeyDown={(event) => {
              // Enter sends, Shift+Enter is a newline; composing an IME character does neither.
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                send();
              }
            }}
          />
          <Button type="submit" variant="primary" disabled={!canSend}>
            Send
          </Button>
        </div>
      </form>
    </section>
  );
}

function MessageRow({ message, uploadsPath }: { message: TranscriptMessage; uploadsPath: string }) {
  const mine = message.from === 'agent';
  return (
    <div className={`flex flex-col gap-1 ${mine ? 'items-end' : 'items-start'}`}>
      <span
        className="flex items-center gap-2 text-2xs"
        style={{ color: 'var(--cn-fg-muted)' }}
        data-numeric
      >
        {SPEAKER[message.from]} ·{' '}
        {new Date(message.createdAt).toLocaleTimeString([], {
          timeStyle: 'short',
        })}
      </span>
      {message.content !== '' && (
        <p
          className="max-w-[85%] rounded-[var(--radius-card)] px-3 py-2 text-sm break-words whitespace-pre-wrap"
          style={
            mine
              ? { background: 'var(--cn-accent)', color: 'var(--cn-accent-contrast)' }
              : { background: 'var(--cn-bg-subtle)' }
          }
        >
          {message.content}
        </p>
      )}
      <SentFiles
        files={message.attachments}
        hrefFor={(file, download) => `${uploadsPath}/${file.id}${download ? '?download=1' : ''}`}
      />
    </div>
  );
}
