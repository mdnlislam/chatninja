import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

import { Shell } from '@/components/Shell';
import { loadCurrentAccount } from '@/server/loaders/account';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const account = await loadCurrentAccount((await headers()).get('cookie'));
  if (!account) redirect('/login');

  return (
    <Shell
      account={{
        name: account.name,
        slug: account.slug,
        tier: account.tier,
        email: account.email,
        role: account.role,
      }}
    >
      {children}
    </Shell>
  );
}
