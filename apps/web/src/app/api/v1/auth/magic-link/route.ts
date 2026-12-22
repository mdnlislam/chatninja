/**
 * POST /api/v1/auth/magic-link
 *
 * Always answers 202, whether or not the address has an account. docs/16 § Abuse controls:
 * the endpoint must not be an account-enumeration oracle, so the only observable difference
 * between a known and an unknown address is that one of them receives an email.
 */
import { sendEmail } from '@chatninja/core';
import { User } from '@chatninja/db';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { magicLinkSchema } from '@/lib/auth/schemas';
import { assertMagicLinkQuota, issueLoginToken } from '@/lib/auth/tokens';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withApi({ public: true, bodySchema: magicLinkSchema }, async (ctx) => {
  const { email } = ctx.body;

  // Rate limiting is keyed on the address hash, so it applies to unknown addresses too —
  // otherwise the limit itself would reveal which addresses exist.
  await assertMagicLinkQuota(email);

  const user = await User.findOne({ email }).lean();
  if (user) {
    const token = await issueLoginToken({
      email,
      purpose: 'login',
      userId: user._id.toHexString(),
      ipHash: ctx.ipHash,
    });

    await sendEmail({
      to: email,
      subject: 'Your Chat Ninja sign-in link',
      text:
        `Sign in to Chat Ninja:\n\n${token.url}\n\n` +
        `This link works once and expires in 15 minutes. ` +
        `If you did not request it, you can ignore this email.`,
    });
  }

  return json({ status: 'sent' }, { status: 202 });
});
