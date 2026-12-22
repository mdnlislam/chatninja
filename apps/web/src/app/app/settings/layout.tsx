'use client';

/** docs/09 § Settings: Account · Team · Identity. Keys keeps its page but only matters with the AI on. Billing arrives with E7. */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

const TABS = [
  ['/app/settings', 'Account'],
  ['/app/settings/team', 'Team'],
  ['/app/settings/identity', 'Identity'],
] as const;

export default function SettingsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-3">
        <h1 className="text-xl font-medium tracking-tight">Settings</h1>
        <nav
          aria-label="Settings sections"
          className="-mx-1 flex gap-1 overflow-x-auto border-b px-1"
          style={{ borderColor: 'var(--cn-border)' }}
        >
          {TABS.map(([href, label]) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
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
  );
}
