/**
 * Request shapes for the sources API.
 *
 * docs/02-decisions.md § Scope by version freezes the v1.0 source list to "website crawl,
 * URLs, files, text, Q&A", with Notion in v1.1. Only four of those are creatable from a
 * JSON body: a `file` source is born from the upload flow once MinIO holds the object and
 * ClamAV has cleared it (docs/05 § File parsing), so there is deliberately no body shape
 * here that could create one, and `notion` has no OAuth token to hang off until v1.1.
 *
 * Every bound mirrors the matching `maxlength` in packages/db/src/models/source.ts, so a
 * body that passes validation cannot then fail Mongoose validation with a 500.
 */
import { z } from 'zod';

export const botParamsSchema = z.object({ id: z.string() });
export const sourceParamsSchema = z.object({ id: z.string(), sourceId: z.string() });

export type BotParams = z.infer<typeof botParamsSchema>;
export type SourceParams = z.infer<typeof sourceParamsSchema>;

const title = z.string().trim().min(1).max(300).optional();

/**
 * Pasted text is capped well below the smallest tier's character allowance. Anything larger
 * is a document, and belongs in the upload flow where it gets virus-scanned first.
 */
const MAX_TEXT_CHARACTERS = 500_000;

const websiteSource = z.object({
  type: z.literal('website'),
  title,
  startUrl: z.url().max(2048),
  // Globs, matched by the crawler's discovery pass (docs/05 § Website crawler).
  includePatterns: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  excludePatterns: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  render: z.boolean().default(false),
  respectRobots: z.boolean().default(true),
  /** Requested budget; the route clamps it to what the tier and the bot's usage allow. */
  maxPages: z.number().int().min(1).max(50_000).optional(),
});

const urlSource = z.object({
  type: z.literal('url'),
  title,
  url: z.url().max(2048),
  render: z.boolean().default(false),
});

const textSource = z.object({
  type: z.literal('text'),
  title,
  text: z.string().trim().min(1).max(MAX_TEXT_CHARACTERS),
});

const qnaSource = z.object({
  type: z.literal('qna'),
  title,
  question: z.string().trim().min(1).max(2000),
  answer: z.string().trim().min(1).max(20_000),
});

export const createSourceSchema = z.discriminatedUnion('type', [
  websiteSource,
  urlSource,
  textSource,
  qnaSource,
]);

export type CreateSourceInput = z.infer<typeof createSourceSchema>;

export const CREATABLE_SOURCE_TYPES = ['website', 'url', 'text', 'qna'] as const;

export { MAX_TEXT_CHARACTERS };
