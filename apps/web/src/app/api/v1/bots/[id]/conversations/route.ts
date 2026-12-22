/**
 * GET /api/v1/bots/:id/conversations — docs/09 § Bots → Conversations.
 *
 * `?format=csv` returns the same rows as the table rather than a second query, so the
 * export can never show a column the table does not.
 */
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { listConversations, toCsv } from '@/lib/bots/conversations';
import { requireBot } from '@/lib/bots/queries';
import { botParamsSchema } from '@/lib/bots/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  state: z.enum(['open', 'handoff', 'closed']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.coerce.date().optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

const CSV_HEADERS = [
  'id',
  'started',
  'lastMessage',
  'channel',
  'state',
  'messages',
  'feedback',
  'lastText',
  'pageUrl',
] as const;

export const GET = withApi(
  { permission: 'conversation:read', paramsSchema: botParamsSchema, querySchema },
  async (ctx) => {
    const bot = await requireBot(ctx.params.id);
    const rows = await listConversations(bot._id, {
      ...(ctx.query.state ? { state: ctx.query.state } : {}),
      ...(ctx.query.before ? { before: ctx.query.before } : {}),
      limit: ctx.query.format === 'csv' ? 200 : ctx.query.limit,
    });

    if (ctx.query.format === 'csv') {
      const csv = toCsv(
        CSV_HEADERS,
        rows.map((row) => [
          row.id,
          row.createdAt.toISOString(),
          row.lastMessageAt?.toISOString() ?? '',
          row.channel,
          row.state,
          String(row.messageCount),
          String(row.feedback),
          row.lastText ?? '',
          row.pageUrl ?? '',
        ]),
      );
      return new Response(csv, {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="conversations-${bot.slug}.csv"`,
        },
      });
    }

    return json({
      conversations: rows,
      nextBefore: rows.at(-1)?.lastMessageAt ?? null,
    });
  },
);
