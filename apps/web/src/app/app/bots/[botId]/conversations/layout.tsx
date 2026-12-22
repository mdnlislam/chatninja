'use client';

/**
 * docs/09 § Bots → Conversations and docs/12 § Inbox UI: the list on the left, the open
 * thread on the right. The list lives in the layout so opening a thread does not reload it.
 *
 * On a narrow screen only one pane fits, so an open thread replaces the list and carries its
 * own way back.
 */
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';

import { useBot } from '@/components/BotWorkspace';
import { Badge, EmptyState, ErrorNote, Loading, Select } from '@/components/ui';
import { usePolling, useResource } from '@/lib/api/useApi';
import { STATE_LABEL, STATE_TONE } from '@/lib/bots/conversationState';
import type { ConversationSummary } from '@/lib/bots/types';

const REFRESH_MS = 5000;

export default function ConversationsLayout({ children }: { children: ReactNode }) {
  const { bot } = useBot();
  const { conversationId } = useParams<{ conversationId?: string }>();
  const [state, setState] = useState('');
  const base = `/api/v1/bots/${bot.id}/conversations`;

  const list = useResource<{ conversations: ConversationSummary[] }>(
    `${base}${state === '' ? '' : `?state=${state}`}`,
  );
  usePolling(list.reload, REFRESH_MS);

  const rows = list.data?.conversations ?? [];
  const waiting = rows.filter((row) => row.unread > 0).length;

  // The tab title is what is visible while the owner works in another tab.
  useEffect(() => {
    const original = document.title;
    if (waiting > 0) document.title = `(${String(waiting)}) ${original}`;
    return () => {
      document.title = original;
    };
  }, [waiting]);

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
      <section
        aria-label="Conversations"
        className={`min-w-0 flex-col gap-3 ${conversationId === undefined ? 'flex' : 'hidden md:flex'}`}
      >
        <div className="flex items-center gap-2">
          <Select
            aria-label="Filter by state"
            value={state}
            onChange={(event) => setState(event.target.value)}
          >
            <option value="">All states</option>
            <option value="open">{STATE_LABEL.open}</option>
            <option value="handoff">{STATE_LABEL.handoff}</option>
            <option value="closed">{STATE_LABEL.closed}</option>
          </Select>
          <a
            href={`${base}?format=csv`}
            className="inline-flex min-h-9 shrink-0 items-center rounded-[var(--radius-control)] border px-3 text-sm"
            style={{ borderColor: 'var(--cn-border)' }}
          >
            Export CSV
          </a>
        </div>

        {list.error !== null && <ErrorNote message={list.error} />}
        {list.loading && list.data === null && <Loading label="Loading conversations" />}
        {list.data !== null && rows.length === 0 && (
          <EmptyState
            title="No conversations yet"
            description="Messages from your website show up here. Open the test chat and send one as a client."
            action={
              <a
                href={`/preview/${bot.id}`}
                target="_blank"
                rel="noreferrer"
                className="text-sm underline underline-offset-2"
              >
                Open test chat
              </a>
            }
          />
        )}

        <ul className="flex flex-col gap-1">
          {rows.map((row) => {
            const selected = row.id === conversationId;
            return (
              <li key={row.id}>
                <Link
                  href={`/app/bots/${bot.id}/conversations/${row.id}`}
                  aria-current={selected ? 'true' : undefined}
                  className="flex flex-col gap-1 rounded-[var(--radius-card)] border px-3 py-2"
                  style={{
                    borderColor: selected ? 'var(--cn-accent)' : 'var(--cn-border)',
                    background: selected ? 'var(--cn-bg-subtle)' : 'var(--cn-bg)',
                  }}
                >
                  <span className="flex items-center justify-between gap-2">
                    <Badge tone={STATE_TONE[row.state]}>{STATE_LABEL[row.state]}</Badge>
                    <span className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }} data-numeric>
                      {row.lastMessageAt === null
                        ? '—'
                        : new Date(row.lastMessageAt).toLocaleString([], {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}
                    </span>
                  </span>
                  <span className="flex items-start justify-between gap-2">
                    <span
                      className={`line-clamp-2 min-w-0 text-xs break-words ${row.unread > 0 ? 'font-medium' : ''}`}
                    >
                      {row.lastText ?? '—'}
                    </span>
                    {row.unread > 0 && (
                      <span
                        className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-2xs"
                        style={{
                          background: 'var(--cn-accent)',
                          color: 'var(--cn-accent-contrast)',
                        }}
                        data-numeric
                      >
                        {row.unread}
                        <span className="sr-only"> unread</span>
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <div className={`min-w-0 ${conversationId === undefined ? 'hidden md:block' : ''}`}>
        {children}
      </div>
    </div>
  );
}
