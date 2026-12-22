/**
 * Reading conversations and leads for the dashboard. docs/09 § Bots (Conversations, Leads).
 *
 * Kept out of the route files because the list, the detail view and the CSV export must
 * agree on what a row IS — three hand-rolled projections is how a CSV ends up with a column
 * the table does not show.
 */
import { Conversation, Lead, Message } from '@chatninja/db';
import type { Types } from 'mongoose';

import { LEAD_FIELDS } from '@/lib/leads/fields';

export interface ConversationRow {
  id: string;
  channel: string;
  state: string;
  visitorSid: string;
  pageUrl: string | null;
  messageCount: number;
  lastText: string | null;
  lastMessageAt: Date | null;
  /** Visitor messages nobody on the team has read. */
  unread: number;
  /** Net thumbs on this conversation's answers: up minus down. */
  feedback: number;
  createdAt: Date;
}

export async function listConversations(
  botId: Types.ObjectId,
  options: { state?: string; limit: number; before?: Date },
): Promise<ConversationRow[]> {
  const filter: Record<string, unknown> = { botId };
  if (options.state) filter['state'] = options.state;
  // Cursor pagination on `lastMessageAt`, which is also the sort key (docs/00 § Conventions).
  if (options.before) filter['lastMessageAt'] = { $lt: options.before };

  const rows = await Conversation.find(filter)
    .sort({ lastMessageAt: -1 })
    .limit(options.limit)
    .lean();
  if (rows.length === 0) return [];

  /*
   * Counts and feedback for every row in ONE aggregation. A per-row count would be N+1
   * queries to render a table, which is the difference between a list that opens instantly
   * and one that does not.
   */
  const ids = rows.map((row) => row._id);
  const stats = await Message.aggregate<{ _id: Types.ObjectId; count: number; feedback: number }>([
    { $match: { conversationId: { $in: ids } } },
    {
      $group: {
        _id: '$conversationId',
        count: { $sum: 1 },
        feedback: {
          $sum: {
            $switch: {
              branches: [
                { case: { $eq: ['$feedback', 'up'] }, then: 1 },
                { case: { $eq: ['$feedback', 'down'] }, then: -1 },
              ],
              default: 0,
            },
          },
        },
      },
    },
  ]);
  const byId = new Map(stats.map((row) => [String(row._id), row]));

  return rows.map((row) => {
    const stat = byId.get(row._id.toHexString());
    return {
      id: row._id.toHexString(),
      channel: row.channel,
      state: row.state,
      visitorSid: row.visitorSid,
      pageUrl: row.pageUrl ?? null,
      messageCount: stat?.count ?? 0,
      lastText: row.lastText ?? null,
      lastMessageAt: row.lastMessageAt ?? null,
      unread: row.unreadForAgents ?? 0,
      feedback: stat?.feedback ?? 0,
      createdAt: row.createdAt,
    };
  });
}

export interface LeadRow {
  id: string;
  source: string;
  conversationId: string | null;
  fields: Record<string, string>;
  createdAt: Date;
}

export async function listLeads(
  botId: Types.ObjectId,
  options: { limit: number },
): Promise<LeadRow[]> {
  const rows = await Lead.find({ botId }).sort({ createdAt: -1 }).limit(options.limit).lean();
  return rows.map((row) => ({
    id: row._id.toHexString(),
    source: row.source,
    conversationId: row.conversationId ? String(row.conversationId) : null,
    fields: Object.fromEntries(row.fields instanceof Map ? row.fields : Object.entries(row.fields)),
    createdAt: row.createdAt,
  }));
}

/**
 * RFC 4180 CSV.
 *
 * Every value is quoted and every embedded quote doubled, which is the only way a lead's
 * "message" — free text a stranger typed, containing commas, quotes and newlines — survives
 * the round trip. A field beginning `=`, `+`, `-` or `@` is prefixed with a single quote:
 * Excel treats those as formulas, and a lead form is an unauthenticated write, so
 * `=HYPERLINK(...)` in a name field would otherwise execute when the customer opens the
 * export. That is CSV injection, and the export is exactly where it lands.
 */
export function toCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const cell = (value: string): string => {
    const guarded = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return `"${guarded.replace(/"/g, '""')}"`;
  };
  return [headers, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
}

export const LEAD_CSV_HEADERS = ['id', 'created', 'source', ...LEAD_FIELDS] as const;

export function leadCsvRow(lead: LeadRow): string[] {
  return [
    lead.id,
    lead.createdAt.toISOString(),
    lead.source,
    ...LEAD_FIELDS.map((field) => lead.fields[field] ?? ''),
  ];
}
