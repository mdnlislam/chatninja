'use client';

/**
 * docs/09 § Bots → Conversations: "table (time, channel, first message, messages, feedback,
 * state), detail drawer with transcript, citations, 'add as Q&A' from any visitor question,
 * export CSV."
 *
 * "Add as Q&A" is the loop that makes the product improve: the question a visitor asked and
 * the bot fumbled becomes an authoritative chunk, and the next visitor gets it right. It
 * posts a `qna` source, which is the same path the Sources tab uses — docs/09 acceptance D3.
 */
import { useState } from 'react';

import { useBot } from '@/components/BotWorkspace';
import { Dialog } from '@/components/Dialog';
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
  TextArea,
  useToast,
} from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useAction, useResource } from '@/lib/api/useApi';
import type { ConversationSummary, TranscriptMessage } from '@/lib/bots/types';

const STATE_TONE = { open: 'neutral', handoff: 'warning', closed: 'success' } as const;

function when(value: string | null): string {
  if (value === null) return '—';
  return new Date(value).toLocaleString();
}

export default function ConversationsPage() {
  const { bot } = useBot();
  const [state, setState] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const list = useResource<{ conversations: ConversationSummary[] }>(
    `/api/v1/bots/${bot.id}/conversations${state === '' ? '' : `?state=${state}`}`,
  );

  const rows = list.data?.conversations ?? [];

  return (
    <div className="flex flex-col gap-6">
      <Card
        title="Conversations"
        description="Every chat this bot has had, newest first."
        actions={
          <div className="flex items-end gap-2">
            <Select
              aria-label="Filter by state"
              value={state}
              onChange={(event) => setState(event.target.value)}
            >
              <option value="">All states</option>
              <option value="open">Open</option>
              <option value="handoff">Handed off</option>
              <option value="closed">Closed</option>
            </Select>
            <a
              href={`/api/v1/bots/${bot.id}/conversations?format=csv`}
              className="inline-flex min-h-9 items-center rounded-[var(--radius-control)] border px-3 text-sm"
              style={{ borderColor: 'var(--cn-border)' }}
            >
              Export CSV
            </a>
          </div>
        }
      >
        {list.error !== null && <ErrorNote message={list.error} />}
        {list.loading && rows.length === 0 && <Loading label="Loading conversations" />}

        {!list.loading && rows.length === 0 && (
          <EmptyState
            title="No conversations yet"
            description="Once the widget is on your site, every chat shows up here with its transcript and citations."
          />
        )}

        {rows.length > 0 && (
          <Table
            headers={['Last message', 'Channel', 'Preview', 'Messages', 'Feedback', 'State', '']}
          >
            {rows.map((row) => (
              <Row key={row.id}>
                <Cell>
                  <span className="text-xs" data-numeric>
                    {when(row.lastMessageAt)}
                  </span>
                </Cell>
                <Cell>
                  <span className="text-xs">{row.channel}</span>
                </Cell>
                <Cell>
                  <span className="line-clamp-2 text-xs">{row.lastText ?? '—'}</span>
                </Cell>
                <Cell numeric>{row.messageCount}</Cell>
                <Cell numeric>
                  {row.feedback === 0
                    ? '—'
                    : row.feedback > 0
                      ? `+${String(row.feedback)}`
                      : row.feedback}
                </Cell>
                <Cell>
                  <Badge tone={STATE_TONE[row.state]}>{row.state}</Badge>
                </Cell>
                <Cell>
                  <Button onClick={() => setOpenId(row.id)}>Open</Button>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Card>

      {openId !== null && (
        <TranscriptDialog botId={bot.id} conversationId={openId} onClose={() => setOpenId(null)} />
      )}
    </div>
  );
}

function TranscriptDialog({
  botId,
  conversationId,
  onClose,
}: {
  botId: string;
  conversationId: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const detail = useResource<{
    conversation: ConversationSummary;
    messages: TranscriptMessage[];
  }>(`/api/v1/bots/${botId}/conversations/${conversationId}`);

  const [qnaFor, setQnaFor] = useState<string | null>(null);
  const [answer, setAnswer] = useState('');

  async function addQna(): Promise<void> {
    if (qnaFor === null) return;
    const created = await run(() =>
      apiFetch(`/api/v1/bots/${botId}/sources`, {
        method: 'POST',
        body: JSON.stringify({ type: 'qna', question: qnaFor, answer }),
      }),
    );
    if (created) {
      toast('Added as an authoritative answer');
      setQnaFor(null);
      setAnswer('');
    }
  }

  return (
    <Dialog title="Transcript" onClose={onClose}>
      {detail.loading && <Loading />}
      {detail.error !== null && <ErrorNote message={detail.error} />}

      {detail.data !== null && (
        <>
          <p className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }}>
            {detail.data.conversation.channel} · started {when(detail.data.conversation.createdAt)}
            {detail.data.conversation.pageUrl !== null && ` · ${detail.data.conversation.pageUrl}`}
          </p>

          <div className="flex max-h-80 flex-col gap-3 overflow-y-auto">
            {detail.data.messages.map((message) => (
              <div key={message.id} className="flex flex-col gap-1">
                <span
                  className="flex items-center gap-2 text-2xs"
                  style={{ color: 'var(--cn-fg-muted)' }}
                >
                  {message.from === 'visitor' ? 'Visitor' : 'Bot'}
                  {message.cacheHit && <Badge>cached</Badge>}
                  {message.feedback !== null && (
                    <Badge tone={message.feedback === 'up' ? 'success' : 'danger'}>
                      {message.feedback === 'up' ? 'helpful' : 'not helpful'}
                    </Badge>
                  )}
                </span>
                <p
                  className="rounded-[var(--radius-card)] px-3 py-2 text-sm whitespace-pre-wrap"
                  style={{ background: 'var(--cn-bg-subtle)' }}
                >
                  {message.content}
                </p>
                {message.citations.length > 0 && (
                  <ul
                    className="flex flex-col gap-0.5 ps-3 text-2xs"
                    style={{ color: 'var(--cn-fg-muted)' }}
                  >
                    {message.citations.map((citation, index) => (
                      <li key={`${message.id}-${String(index)}`}>
                        [{index + 1}]{' '}
                        {citation.url === null ? (
                          (citation.title ?? 'Untitled')
                        ) : (
                          <a
                            href={citation.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline underline-offset-2"
                          >
                            {citation.title ?? citation.url}
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {message.from === 'visitor' && (
                  <div>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setQnaFor(message.content);
                        setAnswer('');
                      }}
                    >
                      Add as Q&amp;A
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {qnaFor !== null && (
        <div
          className="flex flex-col gap-3 rounded-[var(--radius-card)] border p-3"
          style={{ borderColor: 'var(--cn-border)' }}
        >
          <p className="text-xs font-medium">“{qnaFor}”</p>
          <Field
            label="The answer you want next time"
            hint="This becomes authoritative and outranks crawled pages."
          >
            {({ id, describedBy }) => (
              <TextArea
                id={id}
                aria-describedby={describedBy}
                rows={3}
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
              />
            )}
          </Field>
          {error !== null && <ErrorNote message={error} />}
          <div className="flex justify-end gap-2">
            <Button onClick={() => setQnaFor(null)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={busy || answer.trim() === ''}
              onClick={() => void addQna()}
            >
              {busy ? 'Saving…' : 'Save Q&A'}
            </Button>
          </div>
        </div>
      )}

      <div className="flex justify-end">
        <Button onClick={onClose}>Close</Button>
      </div>
    </Dialog>
  );
}
