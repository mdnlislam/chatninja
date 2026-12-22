/**
 * The hosted chat page. docs/08 § Hosted page and iframe.
 *
 * "Full-page chat with the same engine" is meant literally: this page ships no chat code of
 * its own. It loads the same `cn.js` a customer pastes onto their own site, with the same
 * bot id, and lets the widget mount itself — so a bug fixed in the widget is fixed here,
 * and the two can never drift into two different chat experiences.
 *
 * `openOnLoad` is the only difference: on a page whose entire purpose is the chat, a closed
 * launcher in the corner would be absurd.
 */
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { loadHostedBot } from '@/server/loaders/hostedBot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ accountSlug: string; botSlug: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { accountSlug, botSlug } = await params;
  const hosted = await loadHostedBot(accountSlug, botSlug);
  if (!hosted) return { title: 'Not found' };
  return {
    title: `${hosted.config.name} — ${hosted.accountName}`,
    // A hosted bot page is a support surface, not content anyone should find in search.
    robots: { index: false, follow: false },
  };
}

export default async function HostedBotPage({ params }: PageProps) {
  const { accountSlug, botSlug } = await params;
  const hosted = await loadHostedBot(accountSlug, botSlug);
  if (!hosted) notFound();

  const { config } = hosted;

  return (
    <main
      className="flex min-h-dvh flex-col items-center justify-center gap-6 px-6 py-16"
      style={{ background: 'var(--cn-bg-subtle)' }}
    >
      <div className="flex max-w-md flex-col items-center gap-2 text-center">
        <h1 className="text-xl font-medium tracking-tight text-balance">{config.name}</h1>
        <p className="text-sm" style={{ color: 'var(--cn-fg-muted)' }}>
          {config.welcome === '' ? `Send ${hosted.accountName} a message.` : config.welcome}
        </p>
      </div>

      {/*
        The launcher opens itself once the SDK has booted. `$cn.push` is safe before load —
        that is what the queue in the loader is for (W3) — so this script can run first.
      */}
      <script
        dangerouslySetInnerHTML={{
          __html: `window.CN_BOT_ID=${JSON.stringify(config.botId)};window.$cn=window.$cn||{q:[],push:function(c){this.q.push(c)}};$cn.push(["do","chat:open"]);`,
        }}
      />
      <script async src="/widget/v1/cn.js" />
    </main>
  );
}
