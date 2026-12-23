/** Tunable domain constants, kept in one file so they can be adjusted without hunting. */

export const SESSION = {
  /** Refresh the rolling expiry at most once a day, to avoid a write per request. */
  refreshAfterMs: 24 * 60 * 60 * 1000,
} as const;
