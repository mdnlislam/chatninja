/**
 * POST /api/v1/bots/:id/sources/upload
 *
 * File sources cannot be created from a JSON body (apps/web/src/lib/sources/schemas.ts):
 * the bytes have to land in MinIO and be virus-scanned first. This is that path.
 * docs/05 § File parsing: 20 MB, ClamAV before parse, key `{accountId}/{sourceId}/{filename}`.
 */
import { ABUSE, audit, createFileStore, fileObjectKey } from '@chatninja/core';
import { Source } from '@chatninja/db';
import { ValidationError } from '@chatninja/shared';
import { Types } from 'mongoose';

import { withApi } from '@/lib/api/handler';
import { json } from '@/lib/api/problem';
import { evaluateFairUse, isPaused } from '@/lib/sources/fairUse';
import { enqueueIngest } from '@/lib/sources/pipeline';
import { accountLimits, botUsage, requireBotId } from '@/lib/sources/queries';
import { botParamsSchema } from '@/lib/sources/schemas';
import { serializeSource, type SourceRecord } from '@/lib/sources/serialize';
import { resolveUploadScanner } from '@/lib/sources/upload';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PARSEABLE_MIME: Record<string, true> = {
  'application/pdf': true,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': true,
  'text/csv': true,
  'application/csv': true,
  'text/plain': true,
  'text/markdown': true,
  'text/x-markdown': true,
};

const PARSEABLE_EXT: Record<string, true> = {
  pdf: true,
  docx: true,
  csv: true,
  txt: true,
  md: true,
  markdown: true,
};

function extensionOf(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

function isParseable(filename: string, mime: string): boolean {
  const type = (mime.split(';')[0] ?? '').trim().toLowerCase();
  return PARSEABLE_MIME[type] === true || PARSEABLE_EXT[extensionOf(filename)] === true;
}

export const POST = withApi(
  { permission: 'bot:write', paramsSchema: botParamsSchema },
  async (ctx) => {
    const botId = await requireBotId(ctx.params.id);
    const form = await ctx.request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      throw new ValidationError('A file field named "file" is required');
    }

    const filename = file.name || 'upload';
    const mime = file.type || 'application/octet-stream';
    if (!isParseable(filename, mime)) {
      throw new ValidationError('Chat Ninja reads pdf, docx, txt, md and csv files');
    }
    if (file.size > ABUSE.maxUploadBytes) {
      throw new ValidationError(
        `The file is ${Math.ceil(file.size / 1_048_576)} MB; the limit is ${ABUSE.maxUploadBytes / 1_048_576} MB`,
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const scan = await resolveUploadScanner().scan(buffer, filename);
    if (!scan.clean) {
      throw new ValidationError(
        `The virus scan rejected this file${scan.signature ? ` (${scan.signature})` : ''}`,
      );
    }

    const limits = await accountLimits();
    const usage = await botUsage(botId);
    const report = evaluateFairUse(
      { pages: usage.pages + 1, characters: usage.characters + buffer.byteLength },
      limits,
    );
    const paused = isPaused(report);

    const sourceId = new Types.ObjectId();
    const fileKey = fileObjectKey(ctx.session.accountId, sourceId.toHexString(), filename);
    await createFileStore().put(fileKey, buffer, mime);

    const titleEntry = form.get('title');
    const title =
      typeof titleEntry === 'string' && titleEntry.trim().length > 0
        ? titleEntry.trim().slice(0, 300)
        : filename;

    const [created] = await Source.create([
      {
        _id: sourceId,
        botId,
        type: 'file',
        title,
        file: { fileKey, filename, mime, size: buffer.byteLength },
        status: paused ? 'paused' : 'queued',
        error: paused ? report.message : null,
        pages: 1,
        pagesTotal: 1,
        characters: 0,
      },
    ]);

    const source = created!.toObject() as SourceRecord;

    await audit({
      entity: 'source',
      entityId: sourceId.toHexString(),
      action: 'source.created',
      after: {
        botId: botId.toHexString(),
        type: 'file',
        title,
        status: source.status,
        filename,
      },
    });

    const jobId = paused
      ? null
      : await enqueueIngest({
          type: 'file',
          sourceId: sourceId.toHexString(),
          botId: botId.toHexString(),
          resync: false,
        });

    return json({ source: serializeSource(source), fairUse: report, jobId }, { status: 201 });
  },
);
