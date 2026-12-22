/**
 * The two shapes the parse stage passes around.
 *
 * `ParsedFile` is what one format parser produces from bytes; `ParsedDocument` is what the
 * `parse.source` processor persists as a `documents` row (docs/04 § documents) and hands to
 * the embed stage.
 *
 * A parser reports a permanent failure by *returning* `error`, not by throwing: docs/05 I3's
 * "no text layer" is a property of the file and re-running the job three times cannot change
 * it, whereas a thrown error is left to BullMQ's 3 retries. Keeping the two apart is the
 * whole reason `error` is part of the return type.
 */
export interface FileInput {
  buffer: Buffer;
  filename: string;
  mime: string;
}

export interface ParsedFile {
  content: string;
  /** From the file's own metadata (PDF Info, first heading); the caller falls back to the filename. */
  title?: string | undefined;
  /** Set *instead of* usable content. Surfaced verbatim on `source.error`. */
  error?: string | undefined;
}

export interface ParsedDocument {
  /** docs/04 § documents: URL for a crawled page, filename for a file, a label for text and Q&A. */
  urlOrName: string;
  title?: string | undefined;
  content: string;
  /**
   * docs/05 § Text and Q&A. The embed stage copies this onto the chunk, which docs/02
   * § Retrieval math boosts x1.5 in fusion — the mechanism behind docs/09 D3.
   */
  authoritative: boolean;
}
