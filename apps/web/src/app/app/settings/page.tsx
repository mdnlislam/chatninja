'use client';

/** docs/09 § Settings → Account: "name, slug, timezone, retention default". */
import { useEffect, useState } from 'react';

import {
  Badge,
  Button,
  Card,
  Cell,
  ErrorNote,
  Field,
  Loading,
  Row,
  Select,
  Table,
  TextInput,
  useToast,
} from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useAction, useResource } from '@/lib/api/useApi';
import type { AccountSummary } from '@/lib/bots/types';

const FEATURE_LABELS: Record<string, string> = {
  badge_removal: 'Remove the widget badge',
  inbox_routing: 'Shared inbox and routing',
  channels: 'WhatsApp and Slack',
  tools: 'HTTP tools',
  rich_messages: 'Cards and forms',
  typing_preview: 'Typing preview',
  analytics_full: 'Full analytics',
  notion: 'Notion sync',
  importer: 'Importers',
  scheduled_recrawl: 'Scheduled re-crawl',
  workspaces: 'Agency workspaces',
  white_label: 'White label',
  custom_domains: 'Custom domains',
};

export default function AccountSettingsPage() {
  const toast = useToast();
  const resource = useResource<{ account: AccountSummary }>('/api/v1/accounts');
  const { busy, error, run } = useAction();

  const [name, setName] = useState('');
  const [retention, setRetention] = useState('');

  const account = resource.data?.account ?? null;

  useEffect(() => {
    if (account === null) return;
    setName(account.name);
    setRetention(account.retentionDays === null ? '' : String(account.retentionDays));
  }, [account]);

  async function save(): Promise<void> {
    const result = await run(() =>
      apiFetch<{ account: AccountSummary }>('/api/v1/accounts', {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          retentionDays: retention === '' ? null : Number(retention),
        }),
      }),
    );
    if (result) {
      resource.set(result);
      toast('Account saved');
    }
  }

  if (resource.error !== null) return <ErrorNote message={resource.error} />;
  if (account === null) return <Loading label="Loading account" />;

  const enabled = Object.entries(account.features).filter(([, on]) => on);

  return (
    <div className="flex flex-col gap-6">
      <Card title="Account">
        <Field label="Name">
          {({ id }) => (
            <TextInput
              id={id}
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>

        <Field label="Slug" hint="Part of your hosted page URLs. Fixed once created.">
          {({ id, describedBy }) => (
            <TextInput
              id={id}
              aria-describedby={describedBy}
              value={account.slug}
              readOnly
              disabled
            />
          )}
        </Field>

        <Field
          label="Keep conversations for"
          hint="Older conversations and their messages are deleted on this schedule."
        >
          {({ id, describedBy }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              value={retention}
              onChange={(event) => setRetention(event.target.value)}
            >
              <option value="">Forever</option>
              <option value="30">30 days</option>
              <option value="90">90 days</option>
              <option value="365">1 year</option>
            </Select>
          )}
        </Field>

        {error !== null && <ErrorNote message={error} />}

        <div className="flex justify-end">
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save account'}
          </Button>
        </div>
      </Card>

      <Card
        title="Plan"
        description="Chat Ninja is a one-time licence. Nothing here is metered by messages, seats or resolutions."
      >
        <Table headers={['', 'Value']}>
          <Row>
            <Cell>Plan</Cell>
            <Cell>
              <Badge tone={account.tier === 'none' ? 'warning' : 'success'}>
                {account.tier === 'none' ? 'trial' : account.tier}
              </Badge>
            </Cell>
          </Row>
          <Row>
            <Cell>Bots</Cell>
            <Cell numeric>{account.limits.bots}</Cell>
          </Row>
          <Row>
            <Cell>Characters per bot</Cell>
            <Cell numeric>{account.limits.charsPerBot.toLocaleString()}</Cell>
          </Row>
          <Row>
            <Cell>Pages per bot</Cell>
            <Cell numeric>{account.limits.pagesPerBot.toLocaleString()}</Cell>
          </Row>
          <Row>
            <Cell>Trial messages used</Cell>
            <Cell numeric>
              {account.trial.used} / {account.trial.cap}
            </Cell>
          </Row>
          <Row>
            <Cell>Team members</Cell>
            <Cell>Unlimited</Cell>
          </Row>
        </Table>

        {enabled.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {enabled.map(([flag]) => (
              <Badge key={flag} tone="accent">
                {FEATURE_LABELS[flag] ?? flag}
              </Badge>
            ))}
          </div>
        )}

        <p className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }}>
          Purchasing and upgrades arrive with billing (docs/11).
        </p>
      </Card>
    </div>
  );
}
