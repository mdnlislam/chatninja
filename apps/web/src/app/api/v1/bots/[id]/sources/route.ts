/**
 * GET · POST /api/v1/bots/:id/sources
 *
 * The Sources tab of docs/09 § Bots: "add website/url/file/text/Q&A; progress with per-page
 * status; retrain; delete; fair-use meter". Creation kicks off docs/05 § Pipeline by
 * enqueuing `source.ingest`; every stage after that belongs to apps/worker.
 *
 * A source is addressed under its bot, and the bot is resolved through the scoped model
 * first, so another account's bot id 404s before any source is touched.
 */
import { audit, verifyDomainOwnership } from '@chatninja/core';
import { Source } from '@chatninja/db';
import { ValidationError } from '@chatninja/shared';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import {
  clampMaxPages,
  evaluateFairUse,
  isPaused,
  projectedCost,
  sumUsage,
} from '@/lib/sources/fairUse';
import { enqueueIngest } from '@/lib/sources/pipeline';
import { accountLimits, botUsage, listSources, requireBotId } from '@/lib/sources/queries';
import { botParamsSchema, createSourceSchema } from '@/lib/sources/schemas';
import { buildSourceFields, serializeSource, type SourceRecord } from '@/lib/sources/serialize';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = withApi(
  { permission: 'bot:read', paramsSchema: botParamsSchema },
  async (ctx) => {
    const botId = await requireBotId(ctx.params.id);
    const [sources, limits] = await Promise.all([listSources(botId), accountLimits()]);

    // The meter is summed from the rows already fetched rather than re-queried: the list and
    // the meter must agree, and two queries could disagree across a concurrent crawl update.
    return json({
      sources: sources.map(serializeSource),
      fairUse: evaluateFairUse(sumUsage(sources), limits),
    });
  },
);

export const POST = withApi(
  { permission: 'bot:write', paramsSchema: botParamsSchema, bodySchema: createSourceSchema },
  async (ctx) => {
    const botId = await requireBotId(ctx.params.id);

    if (ctx.body.type === 'website' && !ctx.body.respectRobots) {
      // docs/05 acceptance I7: a robots override requires a verified domain (DNS TXT or
      // meta tag). The processor re-checks; this is the fail-fast at the door.
      const verified = await verifyDomainOwnership(ctx.session.accountId, ctx.body.startUrl);
      if (!verified) {
        throw new ValidationError(
          'Ignoring robots.txt requires a verified domain (DNS TXT _chatninja-verify or a chatninja-verify meta tag)',
        );
      }
    }

    const limits = await accountLimits();
    const usage = await botUsage(botId);
    const cost = projectedCost(ctx.body);
    const report = evaluateFairUse(
      { pages: usage.pages + cost.pages, characters: usage.characters + cost.characters },
      limits,
    );

    /*
     * docs/05 § Fair use: at 100% "crawl stops with a clear message and an upgrade CTA;
     * existing content stays live", and docs/02 § Commercial adds "never a disabled bot".
     * So the source is still created and the bot is never touched — the source is parked at
     * `paused` carrying the message, and no ingest job is enqueued. A re-sync after an
     * upgrade is what resumes it.
     */
    const paused = isPaused(report);

    // Only a website crawl declares a page budget; every other type is a single document.
    const requestedMaxPages = ctx.body.type === 'website' ? ctx.body.maxPages : 1;

    const [created] = await Source.create([
      {
        ...buildSourceFields(ctx.body, botId, clampMaxPages(requestedMaxPages, report)),
        status: paused ? 'paused' : 'queued',
        error: paused ? report.message : null,
      },
    ]);

    const source = created!.toObject() as SourceRecord;
    const sourceId = source._id.toHexString();

    await audit({
      entity: 'source',
      entityId: sourceId,
      action: 'source.created',
      after: {
        botId: botId.toHexString(),
        type: source.type,
        title: source.title,
        status: source.status,
        fairUse: report.status,
      },
    });

    const jobId = paused
      ? null
      : await enqueueIngest({
          type: source.type,
          sourceId,
          botId: botId.toHexString(),
          resync: false,
        });

    return json({ source: serializeSource(source), fairUse: report, jobId }, { status: 201 });
  },
);
