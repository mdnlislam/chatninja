/**
 * POST /api/v1/bots/:id/sources/:sourceId/resync — the "retrain" button in docs/09 § Bots.
 *
 * Re-runs docs/05 § Pipeline for one source with `resync: true`, which is what lets the
 * crawler use its stored `etag`/`last-modified` validators and skip unchanged pages — the
 * behaviour acceptance I5 measures ("3 changed pages → exactly 3 documents re-embedded").
 *
 * It is also how a source parked by fair use comes back: re-check the meter, and if the bot
 * is under the line again (an upgrade, or another source deleted), queue it.
 */
import { audit } from '@chatninja/core';
import { Source } from '@chatninja/db';
import { NotFoundError } from '@chatninja/shared';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { evaluateFairUse, isPaused } from '@/lib/sources/fairUse';
import { enqueueIngest } from '@/lib/sources/pipeline';
import { accountLimits, botUsage, findSource, requireBotId } from '@/lib/sources/queries';
import { sourceParamsSchema } from '@/lib/sources/schemas';
import { serializeSource } from '@/lib/sources/serialize';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withApi(
  { permission: 'bot:write', paramsSchema: sourceParamsSchema },
  async (ctx) => {
    const botId = await requireBotId(ctx.params.id);
    const existing = await findSource(botId, ctx.params.sourceId);
    if (!existing) throw new NotFoundError();

    const limits = await accountLimits();
    // This source's own counters are excluded: it is about to replace its own documents, so
    // charging the bot for them twice would park a legitimate re-sync at `paused`.
    const usage = await botUsage(botId, existing._id);
    const report = evaluateFairUse(usage, limits);
    const paused = isPaused(report);

    /*
     * Counters are not reset here. docs/05 § Fair use: "existing content stays live" — the
     * bot keeps answering from the current chunks while the re-sync runs, and the pipeline
     * moves each counter as it replaces the content behind it.
     */
    const updated = await Source.findOneAndUpdate(
      { _id: existing._id, botId },
      { $set: { status: paused ? 'paused' : 'queued', error: paused ? report.message : null } },
    )
      .setOptions({ returnDocument: 'after' })
      .lean();
    if (!updated) throw new NotFoundError();

    const sourceId = existing._id.toHexString();

    await audit({
      entity: 'source',
      entityId: sourceId,
      action: 'source.resynced',
      before: { status: existing.status, pages: existing.pages, chunks: existing.chunks },
      after: { status: updated.status, fairUse: report.status },
    });

    const jobId = paused
      ? null
      : await enqueueIngest({
          type: existing.type,
          sourceId,
          botId: botId.toHexString(),
          resync: true,
        });

    return json({ source: serializeSource(updated), fairUse: report, jobId });
  },
);
