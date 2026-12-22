/**
 * The hosted chat page's loader. docs/08 § Hosted page and iframe:
 * `bots.chatninja.ai/<account>/<bot>`.
 *
 * Public, so there is no session to derive a scope from — the two slugs in the URL are the
 * claim. The account is resolved first, unscoped and declared with `runAsSystem`; the bot
 * is then read INSIDE that account's scope, so a bot slug that exists under a different
 * account is invisible rather than merely mismatched. Doing it the other way round (find
 * the bot by slug, then check its account) is the cross-tenant read this ordering prevents.
 *
 * Only published bots are served. A draft is a bot whose owner has not decided it is ready
 * to answer strangers, and the hosted page is the most public surface there is.
 */
import 'server-only';

import { Account, Bot, connect, runAsSystem, runWithTenant } from '@chatninja/db';

import { publicBotConfig, type PublicBotConfig } from '@/lib/bots/serialize';

export interface HostedBot {
  accountName: string;
  config: PublicBotConfig;
}

export async function loadHostedBot(
  accountSlug: string,
  botSlug: string,
): Promise<HostedBot | null> {
  await connect();
  const account = await runAsSystem('hosted page: resolve account slug', () =>
    Account.findOne({ slug: accountSlug.toLowerCase(), deletedAt: null })
      .setOptions({ skipTenancy: true })
      .select('_id name')
      .lean(),
  );
  if (!account) return null;

  return runWithTenant({ accountId: account._id.toHexString() }, async () => {
    const bot = await Bot.findOne({ slug: botSlug.toLowerCase(), status: 'published' }).lean();
    if (!bot) return null;
    return { accountName: account.name, config: publicBotConfig(bot) };
  });
}
