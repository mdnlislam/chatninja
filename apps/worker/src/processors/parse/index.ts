/**
 * `parse.source` — the non-crawl half of docs/05 § Pipeline.
 *
 * `source.created` → **parse** (file/text/qna) → `documents` → `embed.document`. Website and
 * URL sources arrive at `documents` through the crawl queue instead; this processor refuses
 * them rather than guessing.
 *
 * Failure is split deliberately in two, and the split is the design:
 *   - a *content* failure (no text layer, unsupported type, infected file) is permanent —
 *     three retries cannot give a scan a text layer — so the source is marked `error` with
 *     the message and the job completes;
 *   - an *infrastructure* failure (MinIO unreachable, Mongo down) is thrown and left to
 *     BullMQ's 3 exponential retries (docs/05 § Pipeline).
 */
import { createHash } from 'node:crypto';

import { enqueue } from '@chatninja/core';
import { CrawledDocument, Source } from '@chatninja/db';
import { Types } from 'mongoose';

import { defineProcessor } from '../../lib/defineProcessor';

import { parseCsv } from './csv';
import { parseDocx } from './docx';
import { parsePdf } from './pdf';
import { parsePlain, qnaSourceDocument, textSourceDocument, titleFromFilename } from './plain';
import { fileStore, MAX_FILE_BYTES, virusScanner } from './storage';
import type { FileInput, ParsedDocument, ParsedFile } from './types';

export type { FileInput, ParsedDocument, ParsedFile } from './types';
export { NO_TEXT_LAYER } from './pdf';
export { MAX_CSV_ROWS } from './csv';
export { MAX_FILE_BYTES, setFileStore, setVirusScanner } from './storage';
export type { FileStore, ScanResult, VirusScanner } from './storage';

type FileParser = (input: FileInput) => Promise<ParsedFile> | ParsedFile;

/** docs/02 § Privacy and abuse fixes the upload allow-list; these are its parseable half. */
const BY_MIME: Record<string, FileParser> = {
  'application/pdf': parsePdf,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': parseDocx,
  'text/csv': parseCsv,
  'application/csv': parseCsv,
  'text/plain': parsePlain,
  'text/markdown': parsePlain,
  'text/x-markdown': parsePlain,
};

const BY_EXTENSION: Record<string, FileParser> = {
  pdf: parsePdf,
  docx: parseDocx,
  csv: parseCsv,
  txt: parsePlain,
  md: parsePlain,
  markdown: parsePlain,
};

const SUPPORTED = 'Chat Ninja reads pdf, docx, txt, md and csv files';

function extensionOf(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/**
 * Bytes to text, chosen by media type and then by extension.
 *
 * The extension is a real fallback, not a courtesy: browsers send `application/octet-stream`
 * for `.md` and `.csv` on most platforms, and Windows sends `application/vnd.ms-excel` for a
 * CSV, so trusting the media type alone would reject files the allow-list accepts.
 */
export async function parseFile(input: FileInput): Promise<ParsedFile> {
  // "text/csv; charset=utf-8" is one media type with a parameter, not an unknown one.
  const mime = (input.mime.split(';')[0] ?? '').trim().toLowerCase();
  const extension = extensionOf(input.filename);
  const parser = BY_MIME[mime] ?? BY_EXTENSION[extension];

  if (!parser) {
    return {
      content: '',
      error:
        `unsupported file type "${input.mime || 'unknown'}"` +
        `${extension ? ` (.${extension})` : ''}; ${SUPPORTED}`,
    };
  }

  return parser(input);
}

/**
 * docs/05 § Text and Q&A. The chunk carries the flag, but the chunk is written by the embed
 * stage, and neither `documents` nor the `embed.document` payload has a field for it — so
 * the source type is the carrier, and this is the single definition of what it means.
 * docs/02 § Retrieval math boosts an authoritative chunk x1.5 in fusion.
 */
export function isAuthoritativeSource(type: string): boolean {
  return type === 'qna';
}

/** The parse stage's view of a `sources` row (docs/04 § sources), narrowed to what it reads. */
export interface ParseableSource {
  type: string;
  title?: string | null | undefined;
  text?: string | null | undefined;
  file?:
    { fileKey?: string | null; filename?: string | null; mime?: string | null } | null | undefined;
  qna?: { question?: string | null; answer?: string | null } | null | undefined;
}

export type SourceParseResult = { documents: ParsedDocument[] } | { error: string };

async function documentsForFile(source: ParseableSource): Promise<SourceParseResult> {
  const fileKey = source.file?.fileKey ?? '';
  const filename = source.file?.filename ?? 'upload';
  if (fileKey.length === 0) return { error: 'the source has no stored file' };

  // Throws when unread or unwired: infrastructure, so BullMQ retries it.
  const buffer = await fileStore().get(fileKey);

  if (buffer.byteLength > MAX_FILE_BYTES) {
    return {
      error: `the file is ${Math.ceil(buffer.byteLength / 1_048_576)} MB; the limit is ${MAX_FILE_BYTES / 1_048_576} MB`,
    };
  }

  // docs/05 § File parsing: scan before parse. Never read bytes we have not scanned.
  const scan = await virusScanner().scan(buffer, filename);
  if (!scan.clean) {
    return {
      error: `the virus scan rejected this file${scan.signature ? ` (${scan.signature})` : ''}`,
    };
  }

  const parsed = await parseFile({ buffer, filename, mime: source.file?.mime ?? '' });
  if (parsed.error !== undefined) return { error: parsed.error };
  if (parsed.content.trim().length === 0) return { error: 'no text could be extracted' };

  return {
    documents: [
      {
        urlOrName: filename,
        title: parsed.title ?? titleFromFilename(filename),
        content: parsed.content,
        authoritative: false,
      },
    ],
  };
}

/** Source row to the documents it yields. Pure for `text` and `qna`; reads MinIO for `file`. */
export async function documentsForSource(source: ParseableSource): Promise<SourceParseResult> {
  switch (source.type) {
    case 'file':
      return documentsForFile(source);

    case 'text': {
      const text = source.text ?? '';
      if (text.trim().length === 0) return { error: 'the source has no text' };
      return { documents: [textSourceDocument({ text, title: source.title ?? null })] };
    }

    case 'qna': {
      const question = source.qna?.question ?? '';
      const answer = source.qna?.answer ?? '';
      if (question.trim().length === 0 || answer.trim().length === 0) {
        return { error: 'a Q&A source needs both a question and an answer' };
      }
      return { documents: [qnaSourceDocument({ question, answer })] };
    }

    default:
      return {
        error: `parse.source does not handle a "${source.type}" source; docs/05 § Pipeline routes it to the crawl queue`,
      };
  }
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** docs/05 § Dedupe hashes the *normalised* text, so whitespace churn is not a change. */
const normalise = (content: string): string => content.replace(/\s+/g, ' ').trim();

export const parseSourceProcessor = defineProcessor('parse.source', async ({ data, log }) => {
  // Tenant-scoped by the plugin from the context defineProcessor established.
  const source = await Source.findById(new Types.ObjectId(data.sourceId));
  if (!source) throw new Error(`Source ${data.sourceId} no longer exists`);

  await Source.updateOne({ _id: source._id }, { $set: { status: 'parsing', error: null } });

  const result = await documentsForSource(source);

  if ('error' in result) {
    log.warn({ sourceId: data.sourceId, reason: result.error }, 'source could not be parsed');
    await Source.updateOne({ _id: source._id }, { $set: { status: 'error', error: result.error } });
    return { status: 'error' as const, error: result.error };
  }

  const botId = new Types.ObjectId(data.botId);
  const sourceId = new Types.ObjectId(data.sourceId);
  let characters = 0;
  let embedded = 0;

  for (const parsed of result.documents) {
    const hash = sha256(normalise(parsed.content));
    characters += parsed.content.length;

    const previous = await CrawledDocument.findOne({ sourceId, urlOrName: parsed.urlOrName })
      .select({ hash: 1, status: 1 })
      .lean();

    /*
     * docs/05 § Dedupe / I5: an unchanged document that already has vectors is not
     * re-embedded, so a re-sync of a file nobody touched costs the customer's key nothing.
     *
     * The status below is conditional for the same reason. Writing `parsed` over a document
     * we are deliberately *not* re-embedding would leave it claiming it has no vectors when
     * it does — and the next re-sync would read that back, see a status other than
     * `embedded`, and re-embed every untouched document in the source. I5 asserts the
     * embedding call count, so that regression is silent on the second sync and wrong on
     * the third.
     */
    const unchanged = previous?.hash === hash && previous.status === 'embedded';

    const saved = await CrawledDocument.findOneAndUpdate(
      { sourceId, urlOrName: parsed.urlOrName },
      {
        $set: {
          botId,
          title: parsed.title ?? null,
          content: parsed.content,
          characters: parsed.content.length,
          hash,
          status: unchanged ? 'embedded' : 'parsed',
          error: null,
          fetchedAt: new Date(),
        },
      },
      { upsert: true, new: true },
    );
    if (!saved) throw new Error(`Upsert of document ${parsed.urlOrName} returned nothing`);

    if (unchanged) continue;

    await enqueue('embed.document', {
      accountId: data.accountId,
      botId: data.botId,
      sourceId: data.sourceId,
      documentId: saved._id.toHexString(),
    });
    embedded += 1;
  }

  await Source.updateOne(
    { _id: source._id },
    {
      $set: {
        // `ready` is the embed stage's to set: the source is not answerable until its
        // vectors exist (docs/05 § Pipeline).
        status: embedded > 0 ? 'embedding' : 'ready',
        error: null,
        pages: result.documents.length,
        pagesTotal: result.documents.length,
        characters,
        lastSyncedAt: new Date(),
        contentHash: sha256(result.documents.map((doc) => normalise(doc.content)).join(' ')),
      },
    },
  );

  log.info({ documents: result.documents.length, embedded, characters }, 'source parsed');
  return { documents: result.documents.length, embedded, characters };
});
