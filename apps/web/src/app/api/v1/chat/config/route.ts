/**
 * GET /api/v1/chat/config?botId=… — everything the widget needs to paint itself before the
 * visitor has said anything: welcome line, suggested chips, theme, persona, badge.
 *
 * Public, and therefore under `/api/v1/chat` deliberately: that prefix is the CSRF-exempt
 * one, and the exemption's stated condition is "a per-bot origin allow-list instead", which
 * `withPublicBot` applies here exactly as it does to a message.
 *
 * The response body is `publicBotConfig`, which is a different shape from the dashboard's
 * bot — see the note on the split in lib/bots/serialize.ts. Nothing here is secret; that is
 * a property of the serializer, not of this route, so it stays enforced if this file grows.
 */
import { z } from 'zod';

import { corsPreflight, withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { withPublicBot } from '@/lib/bots/publicBot';
import { publicBotConfig } from '@/lib/bots/serialize';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({ botId: z.string().min(1).max(64) });

export const OPTIONS = corsPreflight();

export const GET = withApi({ public: true, cors: true, querySchema }, async (ctx) =>
  withPublicBot(
    { botId: ctx.query.botId, request: ctx.request, reason: 'widget: resolve bot config' },
    ({ bot }) =>
      Promise.resolve(
        json(
          { config: publicBotConfig(bot) },
          // Short, so a theme change reaches live widgets within a minute, but long enough
          // that a busy page does not refetch on every navigation.
          { headers: { 'cache-control': 'public, max-age=60' } },
        ),
      ),
  ),
);
