'use client';

/**
 * The bot workspace chrome and the context its tabs read.
 *
 * It lives here rather than in the layout file because a Next layout module may only export
 * its default component and Next's own config fields — exporting `useBot` from one is a
 * build error.
 *
 * The bot is loaded once and shared, so switching tabs is instant and eight screens do not
 * each issue their own GET for the same document. A tab that CHANGES the bot calls `setBot`
 * with the route's response, which keeps the header and the other tabs in step without a
 * refetch.
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useMemo, type ReactNode } from 'react';

import { Badge, ErrorNote, Loading } from '@/components/ui';
import { useResource } from '@/lib/api/useApi';
import type { BotSummary } from '@/lib/bots/types';

interface BotContextValue {
  bot: BotSummary;
  setBot: (next: BotSummary) => void;
  reload: () => void;
}

const BotContext = createContext<BotContextValue | null>(null);

export function useBot(): BotContextValue {
  const value = useContext(BotContext);
  if (!value) throw new Error('useBot must be used inside the bot workspace');
  return value;
}

const TABS = [
  ['sources', 'Sources'],
  ['behavior', 'Behavior'],
  ['playground', 'Playground'],
  ['embed', 'Embed'],
  ['conversations', 'Conversations'],
  ['leads', 'Leads'],
  ['handoff', 'Handoff'],
  ['settings', 'Settings'],
] as const;

/** With the AI off there is nothing to teach or test, so only the live chat screens remain. */
const LIVE_CHAT_TABS = [
  ['conversations', 'Conversations'],
  ['embed', 'Embed'],
  ['handoff', 'Replies'],
  ['leads', 'Leads'],
  ['settings', 'Settings'],
] as const;

export function BotWorkspace({ botId, children }: { botId: string; children: ReactNode }) {
  const pathname = usePathname();
  const resource = useResource<{ bot: BotSummary }>(`/api/v1/bots/${botId}`);

  const value = useMemo<BotContextValue | null>(
    () =>
      resource.data === null
        ? null
        : {
            bot: resource.data.bot,
            setBot: (next: BotSummary) => resource.set({ bot: next }),
            reload: resource.reload,
          },
    [resource],
  );

  if (resource.error !== null) {
    return (
      <div className="mx-auto max-w-5xl">
        <ErrorNote message={resource.error} />
      </div>
    );
  }
  if (value === null) return <Loading label="Loading bot" />;

  const { bot } = value;

  return (
    <BotContext.Provider value={value}>
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <header className="flex flex-col gap-3">
          <Link href="/app" className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }}>
            ← All bots
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-medium tracking-tight">{bot.name}</h1>
            <Badge tone={bot.status === 'published' ? 'success' : 'neutral'}>{bot.status}</Badge>
          </div>

          <nav
            aria-label="Bot sections"
            className="-mx-1 flex gap-1 overflow-x-auto border-b px-1"
            style={{ borderColor: 'var(--cn-border)' }}
          >
            {(bot.aiEnabled ? TABS : LIVE_CHAT_TABS).map(([segment, label]) => {
              const href = `/app/bots/${botId}/${segment}`;
              const active = pathname === href || pathname.startsWith(`${href}/`);
              return (
                <Link
                  key={segment}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className="shrink-0 border-b-2 px-3 py-2 text-sm"
                  style={{
                    borderColor: active ? 'var(--cn-accent)' : 'transparent',
                    color: active ? 'var(--cn-fg)' : 'var(--cn-fg-muted)',
                  }}
                >
                  {label}
                </Link>
              );
            })}
          </nav>
        </header>

        {children}
      </div>
    </BotContext.Provider>
  );
}
