'use client';

/**
 * The dashboard shell. docs/09 § Information architecture: "Sidebar: Bots · Conversations ·
 * Leads · Settings".
 *
 * Conversations and Leads are per-bot in v1.0 (they live in the bot workspace), so the
 * sidebar's top level is Bots and Settings; the account-wide inbox that earns its own
 * sidebar entry is v1.1 (docs/12). Linking to a page that does not exist would be worse
 * than an honest two-item sidebar.
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import { ToastHost } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';

export interface ShellAccount {
  name: string;
  slug: string;
  tier: string;
  email: string;
  role: string;
}

const NAV = [
  {
    href: '/app',
    label: 'Bots',
    match: (path: string) => path === '/app' || path.startsWith('/app/bots'),
  },
  {
    href: '/app/settings',
    label: 'Settings',
    match: (path: string) => path.startsWith('/app/settings'),
  },
];

export function Shell({ account, children }: { account: ShellAccount; children: ReactNode }) {
  const pathname = usePathname();

  return (
    <ToastHost>
      <div className="flex min-h-dvh flex-col md:flex-row">
        <aside
          className="flex shrink-0 flex-col gap-6 border-b p-4 md:w-56 md:border-r md:border-b-0"
          style={{ borderColor: 'var(--cn-border)', background: 'var(--cn-bg-subtle)' }}
        >
          <div className="flex flex-col gap-0.5">
            <Link href="/app" className="text-sm font-medium tracking-tight">
              Chat Ninja
            </Link>
            <span className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }}>
              {account.name}
            </span>
          </div>

          <nav aria-label="Main" className="flex gap-1 md:flex-col">
            {NAV.map((item) => {
              const active = item.match(pathname);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className="rounded-[var(--radius-control)] px-3 py-2 text-sm"
                  style={
                    active
                      ? { background: 'var(--cn-accent-subtle)', color: 'var(--cn-accent)' }
                      : { color: 'var(--cn-fg-muted)' }
                  }
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div
            className="mt-auto flex flex-col gap-1 text-2xs"
            style={{ color: 'var(--cn-fg-muted)' }}
          >
            <span className="truncate">{account.email}</span>
            <span>
              {account.role} · {account.tier === 'none' ? 'trial' : account.tier}
            </span>
            {/*
              A plain form POST cannot sign out: every state-changing route needs the
              session-bound CSRF header (lib/api/csrf.ts), which only `apiFetch` sets.
            */}
            <button
              type="button"
              className="mt-1 self-start underline underline-offset-2"
              onClick={() => {
                void apiFetch('/api/v1/auth/logout', { method: 'POST' }).finally(() => {
                  window.location.href = '/login';
                });
              }}
            >
              Sign out
            </button>
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-5 py-8 md:px-8">{children}</main>
      </div>
    </ToastHost>
  );
}
