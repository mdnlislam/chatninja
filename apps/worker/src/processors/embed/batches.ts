/**
 * Batch splitting for the embedding stage.
 *
 * docs/05-ingestion.md § Embedding fixes 100 as the unit twice over — "OpenAI `/v1/embeddings`
 * (batch 100)" and "Upsert to Qdrant in batches of 100" — so one provider response maps to
 * exactly one upsert and a failed batch is re-run as a whole rather than reconciled item by
 * item.
 *
 * Deliberately pure and import-free: the size arithmetic is the part most likely to be
 * quietly wrong (an off-by-one leaves a trailing chunk unembedded and therefore
 * unretrievable), and this way it is testable without a provider, a database or Qdrant.
 */

/** docs/05 § Embedding. */
export const EMBED_BATCH_SIZE = 100;

/**
 * Splits `items` into consecutive batches of at most `size`, preserving order.
 *
 * Order is load-bearing downstream: the provider returns one vector per input and the caller
 * pairs them back up positionally, so a reordering here would attach every chunk to the wrong
 * embedding without failing anything.
 */
export function intoBatches<T>(items: readonly T[], size: number = EMBED_BATCH_SIZE): T[][] {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError(`Batch size must be a positive integer, received ${String(size)}`);
  }

  const batches: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    batches.push(items.slice(start, start + size));
  }
  return batches;
}
