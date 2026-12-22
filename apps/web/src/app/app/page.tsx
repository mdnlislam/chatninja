'use client';

/**
 * The bots list. docs/09 § Bots: "List with status, model, sources count, conversations 7d."
 *
 * Conversations-7d is not shown. It needs a per-bot aggregation over `messages` that no
 * index supports yet, and a column that is wrong is worse than a column that is absent —
 * docs/17 § Analytics rollups (statsDaily) is where that number is meant to come from, and
 * that is E17. Sources count comes from the list endpoint's single grouped query.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { CreateBotDialog } from '@/components/CreateBotDialog';
import {
  Badge,
  Button,
  Card,
  Cell,
  EmptyState,
  ErrorNote,
  Loading,
  Row,
  Table,
} from '@/components/ui';
import { useResource } from '@/lib/api/useApi';
import type { AccountSummary, BotSummary } from '@/lib/bots/types';

const STATUS_TONE = {
  published: 'success',
  draft: 'neutral',
  archived: 'warning',
} as const;

export default function BotsPage() {
  const router = useRouter();
  const bots = useResource<{ bots: BotSummary[] }>('/api/v1/bots');
  const account = useResource<{ account: AccountSummary }>('/api/v1/accounts');
  const [creating, setCreating] = useState(false);

  const limit = account.data?.account.limits.bots ?? 1;
  const used = bots.data?.bots.length ?? 0;
  // docs/11 acceptance L2: the bot count is the one hard gate, so the button says so
  // BEFORE the click rather than after a 403.
  const atLimit = used >= limit;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-medium tracking-tight">Bots</h1>
          <p className="text-xs" style={{ color: 'var(--cn-fg-muted)' }}>
            <span data-numeric>{used}</span> of <span data-numeric>{limit}</span> on your plan
          </p>
        </div>
        <Button variant="primary" onClick={() => setCreating(true)} disabled={atLimit}>
          {atLimit ? 'Bot limit reached' : 'New bot'}
        </Button>
      </header>

      {bots.error !== null && <ErrorNote message={bots.error} />}
      {bots.loading && <Loading label="Loading bots" />}

      {bots.data !== null && bots.data.bots.length === 0 && (
        <EmptyState
          title="No bots yet"
          description="A bot is an assistant trained on your content. Create one, point it at your website, and paste the snippet on your site."
          action={
            <Button variant="primary" onClick={() => setCreating(true)}>
              Create your first bot
            </Button>
          }
        />
      )}

      {bots.data !== null && bots.data.bots.length > 0 && (
        <Card>
          <Table headers={['Name', 'Status', 'Model', 'Sources', 'Chunks']}>
            {bots.data.bots.map((bot) => (
              <Row key={bot.id}>
                <Cell>
                  <Link
                    href={`/app/bots/${bot.id}`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {bot.name}
                  </Link>
                  <p className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }}>
                    /{bot.slug}
                  </p>
                </Cell>
                <Cell>
                  <Badge tone={STATUS_TONE[bot.status]}>{bot.status}</Badge>
                </Cell>
                <Cell>
                  <span className="text-xs">{bot.model}</span>
                </Cell>
                <Cell numeric>{bot.sourceCount ?? 0}</Cell>
                <Cell numeric>{bot.stats.chunks}</Cell>
              </Row>
            ))}
          </Table>
        </Card>
      )}

      {creating && (
        <CreateBotDialog
          onClose={() => setCreating(false)}
          onCreated={(bot) => {
            setCreating(false);
            router.push(`/app/bots/${bot.id}/sources`);
          }}
        />
      )}
    </div>
  );
}
