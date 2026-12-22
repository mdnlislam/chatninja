'use client';

/**
 * docs/09 § Settings → Identity: "HMAC secret, rotate." docs/08 § Identity is the contract.
 *
 * The secret is shown exactly once, in the response to the rotate call. It cannot be read
 * back afterwards — it is encrypted under the account key and `select: false` — and that is
 * the property that makes rotation meaningful rather than decorative. The page says so
 * before you click, not after.
 */
import { useState } from 'react';

import { Button, Card, ErrorNote, Loading, useToast } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useAction, useResource } from '@/lib/api/useApi';
import type { AccountSummary } from '@/lib/bots/types';

const EXAMPLE = `// On your server, never in the browser.
const crypto = require('node:crypto');
const hmac = crypto
  .createHmac('sha256', process.env.CHATNINJA_IDENTITY_SECRET)
  .update(user.email)
  .digest('hex');

// Then, on the page:
$cn.push(['set', 'user:email', [user.email, hmac]]);`;

export default function IdentityPage() {
  const toast = useToast();
  const resource = useResource<{ account: AccountSummary }>('/api/v1/accounts');
  const { busy, error, run } = useAction();
  const [secret, setSecret] = useState<string | null>(null);

  const account = resource.data?.account ?? null;

  async function rotate(): Promise<void> {
    const result = await run(() =>
      apiFetch<{ secret: string }>('/api/v1/accounts/identity', { method: 'POST' }),
    );
    if (result) {
      setSecret(result.secret);
      resource.reload();
      toast('New identity secret generated — copy it now');
    }
  }

  if (resource.error !== null) return <ErrorNote message={resource.error} />;
  if (account === null) return <Loading label="Loading" />;

  return (
    <div className="flex flex-col gap-6">
      <Card
        title="Verified visitors"
        description="Sign a visitor's email on your server and the widget shows them as verified. Unsigned identities still work — they are simply not trusted."
      >
        <p className="text-xs" style={{ color: 'var(--cn-fg-muted)' }}>
          {account.identityConfigured
            ? `A secret is configured${account.identitySetAt === null ? '' : ` (set ${new Date(account.identitySetAt).toLocaleDateString()})`}. Rotating replaces it immediately — signatures made with the old one stop verifying.`
            : 'No secret yet. Generate one to start verifying visitors.'}
        </p>

        {error !== null && <ErrorNote message={error} />}

        <div>
          <Button variant="primary" disabled={busy} onClick={() => void rotate()}>
            {busy
              ? 'Generating…'
              : account.identityConfigured
                ? 'Rotate secret'
                : 'Generate secret'}
          </Button>
        </div>

        {secret !== null && (
          <div
            className="flex flex-col gap-2 rounded-[var(--radius-card)] border p-3"
            style={{ borderColor: 'var(--cn-accent)' }}
          >
            <p className="text-xs font-medium">Copy this now — it is not shown again.</p>
            <code className="overflow-x-auto text-2xs break-all">{secret}</code>
            <div>
              <Button
                onClick={() => {
                  void navigator.clipboard.writeText(secret).then(
                    () => toast('Copied'),
                    () => toast('Could not copy — select it instead', 'error'),
                  );
                }}
              >
                Copy
              </Button>
            </div>
          </div>
        )}
      </Card>

      <Card title="How to use it">
        <pre
          className="overflow-x-auto rounded-[var(--radius-card)] border p-3 text-2xs"
          style={{ borderColor: 'var(--cn-border)', background: 'var(--cn-bg-subtle)' }}
        >
          <code>{EXAMPLE}</code>
        </pre>
      </Card>
    </div>
  );
}
