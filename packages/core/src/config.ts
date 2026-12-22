/**
 * Tunable domain constants, kept in one file so they can be adjusted without hunting
 * through modules. docs/02-decisions.md § Attribution of answers and § Retrieval math are
 * authoritative for the retrieval values; they live here from E1 because docs/06 names this
 * file as their home, and E4 will consume them.
 */

/** docs/02: Strict 0.62 · Balanced 0.45 · Permissive 0.30, on the fused rank. */
export const STRICTNESS_THRESHOLDS = {
  strict: 0.62,
  balanced: 0.45,
  permissive: 0.3,
} as const;

/** docs/02 § Retrieval math. */
export const RETRIEVAL = {
  denseLimit: 20,
  sparseLimit: 20,
  chunksToPrompt: 6,
  /** Q&A pairs are authoritative and boosted in fusion. */
  authoritativeBoost: 1.5,
  contextTokenBudget: 12_000,
  reservedOutputTokens: 1_500,
} as const;

/** docs/02 § Retrieval math and docs/05 § Chunking. */
export const CHUNKING = {
  targetTokens: 700,
  overlapRatio: 0.12,
  encoding: 'cl100k_base',
} as const;

/** docs/02 § Privacy and abuse. */
export const ABUSE = {
  visitorMessagesPer10Min: 20,
  tenantMessagesPerHour: 5_000,
  maxUploadBytes: 20 * 1024 * 1024,
  uploadMimeAllowList: [
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/plain',
    'text/markdown',
    'text/csv',
    'image/png',
    'image/jpeg',
    'image/webp',
  ],
} as const;

/** docs/02 § Commercial: warn at 80%, throttle at 100%, never disable. */
export const FAIR_USE = {
  warnRatio: 0.8,
  throttleRatio: 1,
} as const;

/** docs/16 § Abuse controls (the output filter reuses the shared redactor). */
export const SESSION = {
  /** Refresh the rolling expiry at most once a day, to avoid a write per request. */
  refreshAfterMs: 24 * 60 * 60 * 1000,
} as const;
