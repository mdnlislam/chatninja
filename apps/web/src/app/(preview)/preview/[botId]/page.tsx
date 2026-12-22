/**
 * The Embed tab's preview frame: a blank page with nothing on it but the real widget.
 *
 * A route rather than an `srcdoc` iframe, because `srcdoc` gives the frame an opaque origin
 * and therefore sends `Origin: null` — which `originAllowed` correctly refuses once an
 * allow-list exists. A preview that goes blank exactly when a customer configures their
 * allow-list would be a support ticket for every customer who ever sets one.
 *
 * It requires a dashboard session, so it is not a second public surface. The widget inside
 * is unauthenticated as always: the bot id in the URL is the same claim a customer's page
 * makes, and the same allow-list decides.
 */
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { loadCurrentAccount } from '@/server/loaders/account';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ botId: string }>;
}

export default async function EmbedPreviewPage({ params }: PageProps) {
  const account = await loadCurrentAccount((await headers()).get('cookie'));
  if (!account) redirect('/login');

  const { botId } = await params;

  return (
    <main className="min-h-dvh" style={{ background: 'var(--cn-bg-subtle)' }}>
      <p className="p-4 text-xs" style={{ color: 'var(--cn-fg-muted)' }}>
        Preview — the launcher appears in the corner you chose.
      </p>
      <script dangerouslySetInnerHTML={{ __html: `window.CN_BOT_ID=${JSON.stringify(botId)};` }} />
      <script async src="/widget/v1/cn.js" />
    </main>
  );
}
