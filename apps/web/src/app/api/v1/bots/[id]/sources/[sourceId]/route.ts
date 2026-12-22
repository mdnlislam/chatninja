/**
 * GET · DELETE /api/v1/bots/:id/sources/:sourceId
 *
 * docs/05 acceptance I6: "Delete source → Mongo docs/chunks removed and Qdrant
 * delete-by-filter executed; retrieval no longer returns them."
 *
 * The row goes synchronously so the Sources tab can drop it immediately, and the cascade —
 * documents, chunks, vectors — rides the `purge.source` job, because a thousand-page source
 * plus its Qdrant filter is not work an HTTP request should hold a connection open for.
 * That means the purge processor must work from its payload alone: by the time it runs, the
 * source row it names is already gone.
 */
import { audit, enqueue } from '@chatninja/core';
import { Bot, Source } from '@chatninja/db';
import { NotFoundError } from '@chatninja/shared';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { findSource, requireBotId, toObjectId } from '@/lib/sources/queries';
import { sourceParamsSchema } from '@/lib/sources/schemas';
import { serializeSource } from '@/lib/sources/serialize';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = withApi(
  { permission: 'bot:read', paramsSchema: sourceParamsSchema },
  async (ctx) => {
    const botId = await requireBotId(ctx.params.id);
    const source = await findSource(botId, ctx.params.sourceId);
    if (!source) throw new NotFoundError();

    return json({ source: serializeSource(source) });
  },
);

/*
 * `bot:write`, not `bot:delete`: what is removed is content inside a bot, not the bot. The
 * two resolve identically for all four roles in the current matrix (owner and admin hold
 * both, agent and client_viewer hold neither), so this is about which one stays right when
 * the matrix changes — an editor who may add a source may remove it again.
 */
export const DELETE = withApi(
  { permission: 'bot:write', paramsSchema: sourceParamsSchema },
  async (ctx) => {
    const botId = await requireBotId(ctx.params.id);

    // Scoped by botId as well as by tenant: a source id belonging to another bot of the same
    // account must not resolve through this bot's path either.
    const deleted = await Source.findOneAndDelete({
      _id: toObjectId(ctx.params.sourceId),
      botId,
    }).lean();
    if (!deleted) throw new NotFoundError();

    const sourceId = deleted._id.toHexString();

    await audit({
      entity: 'source',
      entityId: sourceId,
      action: 'source.deleted',
      before: {
        botId: botId.toHexString(),
        type: deleted.type,
        title: deleted.title,
        status: deleted.status,
        pages: deleted.pages,
        characters: deleted.characters,
        chunks: deleted.chunks,
      },
    });

    // Bump now, not only when the purge job finishes: the visitor-facing cache must stop
    // serving this source's answers from the moment the owner deletes it.
    await Bot.updateOne({ _id: botId }, { $inc: { contentVersion: 1 } });

    const jobId = await enqueue('purge.source', { sourceId, botId: botId.toHexString() });

    // 202, not 204: the row is gone but the documents, chunks and vectors are still going.
    return json({ id: sourceId, purgeJobId: jobId }, { status: 202 });
  },
);
