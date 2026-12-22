/**
 * GET /api/v1/bots/:id/leads — docs/09 § Bots → Leads: "table, export CSV".
 */
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { leadCsvRow, LEAD_CSV_HEADERS, listLeads, toCsv } from '@/lib/bots/conversations';
import { requireBot } from '@/lib/bots/queries';
import { botParamsSchema } from '@/lib/bots/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  format: z.enum(['json', 'csv']).default('json'),
});

export const GET = withApi(
  { permission: 'lead:read', paramsSchema: botParamsSchema, querySchema },
  async (ctx) => {
    const bot = await requireBot(ctx.params.id);
    const leads = await listLeads(bot._id, {
      limit: ctx.query.format === 'csv' ? 500 : ctx.query.limit,
    });

    if (ctx.query.format === 'csv') {
      return new Response(toCsv(LEAD_CSV_HEADERS, leads.map(leadCsvRow)), {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="leads-${bot.slug}.csv"`,
        },
      });
    }

    return json({ leads });
  },
);
