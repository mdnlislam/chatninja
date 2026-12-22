/**
 * The wire shape of a source, for the docs/09 § Bots Sources tab ("add website/url/file/
 * text/Q&A; progress with per-page status; retrain; delete; fair-use meter").
 *
 * Content is summarised, never echoed: a `text` source may hold half a million characters
 * and a list of twenty of them would be a multi-megabyte response for a table that shows a
 * one-line label. The full text is already the customer's — it comes back through the
 * documents it produced, not through the list endpoint.
 */
import type { SourceDocument, SourceStatus, SourceType } from '@chatninja/db/models';
import type { Types } from 'mongoose';

import type { CreateSourceInput } from '@/lib/sources/schemas';

export type SourceRecord = SourceDocument & { _id: Types.ObjectId };

const PREVIEW_CHARACTERS = 200;

const preview = (value: string | null | undefined): string | null =>
  value == null ? null : value.slice(0, PREVIEW_CHARACTERS);

export interface SerializedSource {
  id: string;
  type: SourceType;
  title: string | null;
  status: SourceStatus;
  error: string | null;
  pages: number;
  pagesTotal: number;
  characters: number;
  chunks: number;
  schedule: string;
  lastSyncedAt: Date | null;
  embeddingModel: string | null;
  dimensions: number | null;
  config: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}

function config(source: SourceRecord): Record<string, unknown> | null {
  switch (source.type) {
    case 'website':
      return source.website
        ? {
            startUrl: source.website.startUrl ?? null,
            includePatterns: source.website.includePatterns ?? [],
            excludePatterns: source.website.excludePatterns ?? [],
            render: source.website.render ?? false,
            respectRobots: source.website.respectRobots ?? true,
            maxPages: source.website.maxPages ?? null,
          }
        : null;
    case 'url':
      return { url: source.url ?? null };
    case 'file':
      return source.file
        ? {
            filename: source.file.filename ?? null,
            mime: source.file.mime ?? null,
            size: source.file.size ?? null,
          }
        : null;
    case 'text':
      return { preview: preview(source.text) };
    case 'qna':
      return source.qna
        ? { question: source.qna.question ?? null, answer: preview(source.qna.answer) }
        : null;
    default:
      return null;
  }
}

export function serializeSource(source: SourceRecord): SerializedSource {
  return {
    id: source._id.toHexString(),
    type: source.type,
    title: source.title ?? null,
    status: source.status,
    error: source.error ?? null,
    pages: source.pages,
    pagesTotal: source.pagesTotal,
    characters: source.characters,
    chunks: source.chunks,
    schedule: source.schedule,
    lastSyncedAt: source.lastSyncedAt ?? null,
    embeddingModel: source.embeddingModel ?? null,
    dimensions: source.dimensions ?? null,
    config: config(source),
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
  };
}

/**
 * The label the sources list shows when the caller did not supply one. The source model
 * documents this fallback ("derived from the config when not supplied") but cannot compute
 * it, because it has no view of the request body.
 */
export function deriveTitle(input: CreateSourceInput): string {
  if (input.title) return input.title;

  switch (input.type) {
    case 'website':
    case 'url': {
      const raw = input.type === 'website' ? input.startUrl : input.url;
      try {
        const url = new URL(raw);
        return `${url.host}${url.pathname === '/' ? '' : url.pathname}`.slice(0, 300);
      } catch {
        return raw.slice(0, 300);
      }
    }
    case 'text':
      return input.text.split('\n', 1)[0]?.slice(0, 300) || 'Pasted text';
    case 'qna':
      return input.question.slice(0, 300);
  }
}

/**
 * The stored shape of a new source.
 *
 * A `url` source is persisted as a one-page crawl config as well as a bare `url`, so the
 * crawler in apps/worker has exactly one config shape to read for both fetch types
 * (docs/05 § Website crawler takes `startUrl` + `render`, and a single URL is that with
 * `maxPages: 1` and no link following).
 */
export function buildSourceFields(
  input: CreateSourceInput,
  botId: Types.ObjectId,
  maxPages: number,
): Record<string, unknown> {
  const base = { botId, type: input.type, title: deriveTitle(input) };

  switch (input.type) {
    case 'website':
      return {
        ...base,
        website: {
          startUrl: input.startUrl,
          includePatterns: input.includePatterns,
          excludePatterns: input.excludePatterns,
          render: input.render,
          respectRobots: input.respectRobots,
          maxPages,
        },
      };
    case 'url':
      return {
        ...base,
        url: input.url,
        website: {
          startUrl: input.url,
          includePatterns: [],
          excludePatterns: [],
          render: input.render,
          respectRobots: true,
          maxPages: 1,
        },
      };
    case 'text':
      return { ...base, text: input.text, characters: input.text.length };
    case 'qna':
      return {
        ...base,
        qna: { question: input.question, answer: input.answer },
        characters: input.question.length + input.answer.length,
      };
  }
}
