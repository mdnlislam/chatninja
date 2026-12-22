/**
 * POST /api/v1/chat/events — what the visitor has not seen yet: a person's replies, and the
 * whole transcript when the widget opens (`since: 0`).
 *
 * This is the delta-replay endpoint docs/12 § Real-time engine describes as the long-polling
 * fallback. The widget calls it on an interval; after a network drop the next call simply
 * asks for everything past the last `seq` it holds, so nothing is lost and nothing repeats.
 *
 * A POST although it only reads: `sid` is the visitor's sole credential for this transcript,
 * and a query string ends up in access logs and proxies.
 */
import { Conversation, Lead, Message } from '@chatninja/db';
import { z } from 'zod';

import { corsPreflight, withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { withPublicBot } from '@/lib/bots/publicBot';
import { needsHuman } from '@/lib/chat/messages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A longer backlog is paged: the client asks again from the last seq it received. */
const PAGE = 200;

const bodySchema = z.object({
  botId: z.string().min(1).max(64),
  sid: z.string().min(1).max(128),
  since: z.number().int().min(0).default(0),
});

export const OPTIONS = corsPreflight();

export const POST = withApi({ public: true, cors: true, bodySchema }, async (ctx) =>
  withPublicBot(
    {
      botId: ctx.body.botId,
      request: ctx.request,
      requestId: ctx.requestId,
      reason: 'widget: poll conversation',
    },
    async ({ bot }) => {
      const headers = { 'cache-control': 'no-store' };
      const conversation = await Conversation.findOne({
        botId: bot._id,
        visitorSid: ctx.body.sid,
      })
        .select('state')
        .lean();
      if (!conversation) {
        return json(
          { human: needsHuman(bot, 'open'), contactCaptured: false, messages: [] },
          { headers },
        );
      }

      const [messages, lead] = await Promise.all([
        Message.find({
          conversationId: conversation._id,
          seq: { $gt: ctx.body.since },
          // Private notes are for the team only (docs/12 § Notes).
          type: { $ne: 'note' },
        })
          .sort({ seq: 1 })
          .limit(PAGE)
          .lean(),
        // Only needed to restore the panel; an ongoing poll already knows.
        ctx.body.since === 0 ? Lead.exists({ conversationId: conversation._id }) : null,
      ]);

      return json(
        {
          human: needsHuman(bot, conversation.state),
          contactCaptured: lead !== null,
          messages: messages.map((message) => ({
            id: message._id.toHexString(),
            seq: message.seq,
            from: message.from,
            text: message.content,
            // Only the visitor's own ids, so the widget can match its optimistic bubbles.
            clientMsgId: message.from === 'visitor' ? (message.clientMsgId ?? null) : null,
            citations: message.citations ?? [],
            feedback: message.feedback ?? null,
          })),
        },
        { headers },
      );
    },
  ),
);
