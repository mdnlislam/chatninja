'use client';

/**
 * docs/09 § Settings → Team: "invite by email, roles, remove; unlimited."
 *
 * CLAUDE.md rule 3 is a product promise, not a default: there is no seat count that blocks,
 * on any plan, and the page says so rather than leaving it to be inferred.
 */
import { useState } from 'react';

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
import type { MemberSummary } from '@/lib/bots/types';

const ROLE_HINTS: Record<string, string> = {
  owner: 'Everything, including billing and deleting the account.',
  admin: 'Everything except billing and deleting the account.',
  agent: 'Reads bots and conversations, replies. No keys, no settings.',
  client_viewer: 'Read-only, for a client you report to.',
};

export default function TeamPage() {
  const toast = useToast();
  const members = useResource<{ members: MemberSummary[] }>('/api/v1/members');
  const { busy, error, run } = useAction();

  const [email, setEmail] = useState('');
  const [role, setRole] = useState('agent');

  const rows = members.data?.members ?? [];

  async function invite(): Promise<void> {
    const sent = await run(() =>
      apiFetch('/api/v1/members', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), role }),
      }),
    );
    if (sent) {
      toast('Invitation sent');
      setEmail('');
      members.reload();
    }
  }

  async function setMemberRole(id: string, next: string): Promise<void> {
    const done = await run(() =>
      apiFetch(`/api/v1/members/${id}`, { method: 'PATCH', body: JSON.stringify({ role: next }) }),
    );
    if (done) {
      toast('Role updated');
      members.reload();
    }
  }

  async function remove(id: string): Promise<void> {
    const done = await run(() => apiFetch(`/api/v1/members/${id}`, { method: 'DELETE' }));
    if (done !== null) {
      toast('Removed');
      members.reload();
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card
        title="Invite someone"
        description="Seats are unlimited on every plan — invite the whole team."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email">
            {({ id }) => (
              <TextInput
                id={id}
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="teammate@example.com"
              />
            )}
          </Field>
          <Field label="Role" hint={ROLE_HINTS[role]}>
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={role}
                onChange={(event) => setRole(event.target.value)}
              >
                <option value="admin">Admin</option>
                <option value="agent">Agent</option>
                <option value="client_viewer">Client viewer</option>
              </Select>
            )}
          </Field>
        </div>

        {error !== null && <ErrorNote message={error} />}

        <div className="flex justify-end">
          <Button
            variant="primary"
            disabled={busy || email.trim() === ''}
            onClick={() => void invite()}
          >
            {busy ? 'Sending…' : 'Send invitation'}
          </Button>
        </div>
      </Card>

      <Card title="Members">
        {members.error !== null && <ErrorNote message={members.error} />}
        {members.loading && rows.length === 0 && <Loading label="Loading members" />}

        {rows.length > 0 && (
          <Table headers={['Email', 'Role', 'Status', '']}>
            {rows.map((member) => (
              <Row key={member.id}>
                <Cell>
                  <span className="text-sm">{member.email ?? '—'}</span>
                </Cell>
                <Cell>
                  {member.role === 'owner' ? (
                    <Badge tone="accent">owner</Badge>
                  ) : (
                    <Select
                      aria-label={`Role for ${member.email ?? 'member'}`}
                      value={member.role}
                      disabled={busy}
                      onChange={(event) => void setMemberRole(member.id, event.target.value)}
                    >
                      <option value="admin">Admin</option>
                      <option value="agent">Agent</option>
                      <option value="client_viewer">Client viewer</option>
                    </Select>
                  )}
                </Cell>
                <Cell>
                  <Badge tone={member.acceptedAt === null ? 'warning' : 'success'}>
                    {member.acceptedAt === null ? 'invited' : 'active'}
                  </Badge>
                </Cell>
                <Cell>
                  {member.role !== 'owner' && (
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() => {
                        if (confirm(`Remove ${member.email ?? 'this member'} from the account?`)) {
                          void remove(member.id);
                        }
                      }}
                    >
                      Remove
                    </Button>
                  )}
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
