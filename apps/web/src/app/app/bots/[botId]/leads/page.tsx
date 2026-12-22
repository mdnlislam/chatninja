'use client';

/** docs/09 § Bots → Leads: "table, export CSV, webhook URL." */
import { useBot } from '@/components/BotWorkspace';
import { Badge, Card, Cell, EmptyState, ErrorNote, Loading, Row, Table } from '@/components/ui';
import { useResource } from '@/lib/api/useApi';
import type { LeadSummary } from '@/lib/bots/types';

const COLUMNS = ['name', 'email', 'phone', 'company', 'message'] as const;

export default function LeadsPage() {
  const { bot } = useBot();
  const list = useResource<{ leads: LeadSummary[] }>(`/api/v1/bots/${bot.id}/leads`);
  const rows = list.data?.leads ?? [];

  return (
    <Card
      title="Leads"
      description="Captured by the contact form and the handoff card."
      actions={
        <a
          href={`/api/v1/bots/${bot.id}/leads?format=csv`}
          className="inline-flex min-h-9 items-center rounded-[var(--radius-control)] border px-3 text-sm"
          style={{ borderColor: 'var(--cn-border)' }}
        >
          Export CSV
        </a>
      }
    >
      {list.error !== null && <ErrorNote message={list.error} />}
      {list.loading && rows.length === 0 && <Loading label="Loading leads" />}

      {!list.loading && rows.length === 0 && (
        <EmptyState
          title="No leads yet"
          description="When a visitor leaves their details — in the contact form, or after asking for a person — they land here."
        />
      )}

      {rows.length > 0 && (
        <Table headers={['When', 'Source', 'Name', 'Email', 'Phone', 'Company', 'Message']}>
          {rows.map((lead) => (
            <Row key={lead.id}>
              <Cell>
                <span className="text-xs" data-numeric>
                  {new Date(lead.createdAt).toLocaleString()}
                </span>
              </Cell>
              <Cell>
                <Badge tone={lead.source === 'handoff' ? 'warning' : 'neutral'}>
                  {lead.source}
                </Badge>
              </Cell>
              {COLUMNS.map((column) => (
                <Cell key={column}>
                  {column === 'email' && lead.fields[column] !== undefined ? (
                    <a
                      href={`mailto:${lead.fields[column]}`}
                      className="text-xs underline underline-offset-2"
                    >
                      {lead.fields[column]}
                    </a>
                  ) : (
                    <span className="line-clamp-2 text-xs">{lead.fields[column] ?? '—'}</span>
                  )}
                </Cell>
              ))}
            </Row>
          ))}
        </Table>
      )}

      <p className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }}>
        A lead webhook lands with the rest of the integrations work (docs/14). Until then the CSV
        export and this table are how leads leave the product.
      </p>
    </Card>
  );
}
