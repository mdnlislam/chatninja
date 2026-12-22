/**
 * Answer cache. docs/06 § Cache: `cache:{botId}:{hash}` of normalize(message)+contentVersion.
 * Disabled when the question contains identified-user data.
 */
import { createHash } from 'node:crypto';

import { redis } from '../queue';

export interface CachedAnswer {
  text: string;
  citations: Array<{
    chunkId: string;
    documentId: string;
    title: string | null;
    url: string | null;
    snippet: string;
    score: number;
  }>;
}

export function normalizeQuestion(message: string): string {
  return message.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Strictness is part of the key: the same question has a different correct answer under
 * Strict (fallback when ungrounded) and Permissive (a best guess), and serving one for the
 * other is how a guess gets presented as grounded (CLAUDE.md rule 4).
 */
export function cacheKey(
  botId: string,
  message: string,
  contentVersion: number,
  strictness: string,
): string {
  const digest = createHash('sha256')
    .update(`${normalizeQuestion(message)}:${contentVersion}:${strictness}`)
    .digest('hex');
  return `cache:${botId}:${digest}`;
}

const IDENTIFIED = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

export function containsIdentifiedData(message: string): boolean {
  return IDENTIFIED.test(message);
}

export async function readAnswerCache(
  botId: string,
  message: string,
  contentVersion: number,
  strictness: string,
): Promise<CachedAnswer | null> {
  const raw = await redis().get(cacheKey(botId, message, contentVersion, strictness));
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as CachedAnswer;
  } catch {
    return null;
  }
}

export async function writeAnswerCache(
  botId: string,
  message: string,
  contentVersion: number,
  strictness: string,
  answer: CachedAnswer,
  ttlHours: number,
): Promise<void> {
  const ttl = Math.max(1, Math.floor(ttlHours * 3600));
  await redis()
    .set(cacheKey(botId, message, contentVersion, strictness), JSON.stringify(answer), 'EX', ttl)
    .catch(() => undefined);
}
