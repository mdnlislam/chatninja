/**
 * Server loaders are the ONLY place a page reaches the database.
 *
 * Each one opens its own tenant scope. RSC rendering interleaves, so wrapping individual
 * loaders is far more reliable than trying to wrap a render — and the rule that a component
 * never touches a model is what keeps it true.
 */
import 'server-only';

import { Account, connect, runWithTenant } from '@chatninja/db';

import { resolveSession, sessionCookieName } from '@/lib/auth/session';

export interface AccountSummary {
  name: string;
  slug: string;
  tier: string;
  role: string;
  email: string;
  botCount: number;
}

export async function loadCurrentAccount(
  cookieHeader: string | null,
): Promise<AccountSummary | null> {
  const cookieValue = cookieHeader
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${sessionCookieName()}=`))
    ?.split('=')
    .slice(1)
    .join('=');

  // A page can be the first thing a fresh server is asked for, before any API call connected.
  await connect();
  const session = await resolveSession(cookieValue ? decodeURIComponent(cookieValue) : undefined);
  if (!session) return null;

  return runWithTenant(
    { accountId: session.accountId, userId: session.userId, role: session.role },
    async () => {
      const [account, { Bot }] = await Promise.all([
        Account.findById(session.accountId).lean(),
        import('@chatninja/db'),
      ]);
      if (!account) return null;

      return {
        name: account.name,
        slug: account.slug,
        tier: account.tier,
        role: session.role,
        email: session.email,
        botCount: await Bot.countDocuments({}),
      };
    },
  );
}
