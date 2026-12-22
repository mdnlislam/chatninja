/**
 * POST /api/v1/chat/lead — the inline lead form and the handoff contact card
 * (docs/08 § Features, docs/10 § Behavior step 3).
 *
 * Unauthenticated writes into a customer's account are the sharp edge here, so the row is
 * constrained rather than trusted: the field NAMES come from a fixed list, the values are
 * length-capped, and the conversation must be one this bot owns. A visitor cannot invent a
 * field, cannot attach the lead to another bot's conversation, and cannot write anything
 * the dashboard will render as markup (the Leads table escapes, but the cap is what stops
 * a 4 MB "name" from reaching the database at all).
 *
 * Rate limiting rides on the same per-visitor window as messages, so a form cannot be
 * scripted faster than a conversation can.
 */
import { checkChatRateLimit } from '@chatninja/core';
import { Conversation, Lead } from '@chatninja/db';
import { RateLimitedError } from '@chatninja/shared';
import { z } from 'zod';

import { corsPreflight, withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { withPublicBot } from '@/lib/bots/publicBot';
import { leadFieldsSchema } from '@/lib/leads/fields';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A route module may only export route handlers and Next's config fields, so the field
// list lives in lib/leads.ts with the rest of the lead vocabulary.

const bodySchema = z.object({
  botId: z.string().min(1).max(64),
  sid: z.string().min(1).max(128),
  source: z.enum(['form', 'handoff']).default('form'),
  fields: leadFieldsSchema,
});

export const OPTIONS = corsPreflight();

export const POST = withApi({ public: true, cors: true, bodySchema }, async (ctx) =>
  withPublicBot(
    {
      botId: ctx.body.botId,
      request: ctx.request,
      requestId: ctx.requestId,
      reason: 'widget: capture lead',
    },
    async ({ bot, accountId }) => {
      const limit = await checkChatRateLimit({
        botId: ctx.body.botId,
        accountId,
        sid: ctx.body.sid,
        visitorLimit: bot.rateLimit?.perVisitorPer10m,
      });
      /*
       * A form submission cannot answer a Turnstile challenge — the widget shows the
       * challenge on the message path — so a flooding visitor is refused outright here
       * rather than handed a puzzle with nowhere to put the answer.
       */
      if (limit.requiresTurnstile) throw new RateLimitedError(60, 'Too many submissions.');

      const conversation = await Conversation.findOne({
        botId: bot._id,
        visitorSid: ctx.body.sid,
      })
        .select('_id')
        .lean();

      // `.partial()` leaves an explicitly-undefined key in the object; a Map built from it
      // would store `undefined` against a real field name.
      const fields = new Map<string, string>(
        Object.entries(ctx.body.fields).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      );
      if (fields.size === 0) return json({ lead: null }, { status: 200 });

      const [lead] = await Lead.create([
        {
          botId: bot._id,
          conversationId: conversation?._id ?? null,
          fields,
          source: ctx.body.source,
        },
      ]);

      // No audit row: a visitor is not an actor in the customer's account, and the lead
      // itself is the record. docs/04 § auditLog is for state changes made by a principal.
      return json({ lead: { id: lead!._id.toHexString() } }, { status: 201 });
    },
  ),
);
