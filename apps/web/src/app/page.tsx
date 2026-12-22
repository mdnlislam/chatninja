import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { loadCurrentAccount } from '@/server/loaders/account';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The bare address is the way in: sign-in, or the inbox for someone already signed in. */
export default async function HomePage() {
  const account = await loadCurrentAccount((await headers()).get('cookie'));
  redirect(account ? '/chat' : '/login');
}
