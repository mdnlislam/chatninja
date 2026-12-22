/**
 * PDF text extraction.
 *
 * docs/05 § File parsing: "pdf: `pdf-parse` with page markers; scanned PDFs → skip with
 * error 'no text layer' (OCR is v2)."
 *
 * The scanned case is the one that matters. A scan is a valid PDF full of images, and
 * pdf.js reads it perfectly well as a document with zero characters — so without the check
 * below the pipeline would happily create an empty document, embed nothing, and report the
 * source `ready`. The owner would then watch the bot answer "I don't know" about a file it
 * says it has read. docs/05 I3 asserts the exact string, so it is a constant here.
 */
import { PDFParse } from 'pdf-parse';

import { titleFromFilename } from './plain';
import type { FileInput, ParsedFile } from './types';

/** The exact message docs/05 I3 asserts. Do not reword. */
export const NO_TEXT_LAYER = 'no text layer';

/**
 * `[page 3]`, not `## Page 3`: docs/05 § Chunking splits on H1/H2/H3 and prepends the
 * heading path to every chunk. A page number is not a section, and promoting it to a
 * heading would both force a chunk boundary at every page break — cutting sentences that
 * run across one — and stamp "Page 3" on the chunk in place of the section it belongs to.
 */
export function pageMarker(page: number): string {
  return `[page ${page}]`;
}

/** The Info dictionary is `any` from pdf.js; read it as data, one field, defensively. */
function titleFromInfo(info: unknown): string | undefined {
  if (typeof info !== 'object' || info === null) return undefined;
  const value = (info as Record<string, unknown>)['Title'];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export async function parsePdf(input: FileInput): Promise<ParsedFile> {
  // Copied into a fresh Uint8Array: pdf.js transfers the array it is handed to its worker
  // and takes ownership of it, which would leave the caller's Buffer detached.
  const parser = new PDFParse({ data: new Uint8Array(input.buffer) });

  try {
    const extracted = await parser.getText();
    const pages = extracted.pages.filter((page) => page.text.trim().length > 0);

    if (pages.length === 0) return { content: '', error: NO_TEXT_LAYER };

    const content = pages
      .map((page) => `${pageMarker(page.num)}\n${page.text.trim()}`)
      .join('\n\n');

    const info = await parser.getInfo();
    const title = titleFromInfo(info.info) ?? titleFromFilename(input.filename);
    return { content, title };
  } catch (error) {
    // Corrupt, truncated or password-protected: permanent for this upload, so it is
    // returned as an error the owner can act on rather than thrown for three retries.
    const message = error instanceof Error ? error.message : String(error);
    return { content: '', error: `could not read the PDF: ${message}` };
  } finally {
    await parser.destroy();
  }
}
