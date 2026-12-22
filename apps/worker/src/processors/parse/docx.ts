/**
 * Word documents to markdown.
 *
 * docs/05 § File parsing: "docx: `mammoth` → markdown."
 *
 * mammoth does the docx half — it is the only thing that understands Word's styles — but
 * its markdown writer is deprecated upstream and is not in its type definitions, so the
 * HTML it is actually maintained to produce goes through `turndown` instead. That is also
 * the path docs/05 § Extraction already fixes for crawled pages, so a heading in a `.docx`
 * and the same heading on a web page reach the chunker as the same markdown rather than as
 * two dialects of it.
 */
import mammoth from 'mammoth';
import TurndownService from 'turndown';

import { titleFromFilename, titleFromMarkdown } from './plain';
import type { FileInput, ParsedFile } from './types';

/** Minimal structural view of a DOM node; `lib` is ES2023 here, so there is no `Element`. */
interface QueryableNode {
  querySelectorAll(selectors: string): ArrayLike<{ textContent: string | null }>;
}

function cellText(cell: { textContent: string | null }): string {
  // Pipes would end the cell early; newlines would end the row early.
  return (cell.textContent ?? '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');
}

function buildTurndown(): TurndownService {
  const turndown = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
  });

  /*
   * turndown has no table support and flattens every cell into its own paragraph, which
   * destroys exactly the structure docs/05 § Chunking promises to preserve ("never split
   * tables mid-row") and turns a pricing table into a column of orphaned numbers. Emitting
   * pipe rows keeps each record on one line, so a row survives as a row.
   */
  turndown.addRule('gfmTable', {
    filter: 'table',
    replacement: (_content: string, node: unknown): string => {
      const table = node as QueryableNode;
      const rows = Array.from(table.querySelectorAll('tr'))
        .map((row) => Array.from((row as unknown as QueryableNode).querySelectorAll('th,td')))
        .filter((cells) => cells.length > 0)
        .map((cells) => cells.map(cellText));
      if (rows.length === 0) return '';

      const width = Math.max(...rows.map((cells) => cells.length));
      const padded = rows.map((cells) => [
        ...cells,
        ...Array.from({ length: width - cells.length }, () => ''),
      ]);
      const [head = [], ...body] = padded;
      const line = (cells: string[]): string => `| ${cells.join(' | ')} |`;

      return `\n\n${[line(head), line(head.map(() => '---')), ...body.map(line)].join('\n')}\n\n`;
    },
  });

  return turndown;
}

const turndownService = buildTurndown();

export function htmlToMarkdown(html: string): string {
  return turndownService
    .turndown(html)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function parseDocx(input: FileInput): Promise<ParsedFile> {
  let html: string;
  try {
    ({ value: html } = await mammoth.convertToHtml({ buffer: input.buffer }));
  } catch (error) {
    // Not a readable OOXML package (a renamed .doc, a corrupt upload): permanent, so it is
    // returned rather than thrown at BullMQ's retries.
    const message = error instanceof Error ? error.message : String(error);
    return { content: '', error: `could not read the .docx: ${message}` };
  }

  const content = htmlToMarkdown(html);
  if (content.length === 0) return { content: '', error: 'the document contains no text' };

  return { content, title: titleFromMarkdown(content) ?? titleFromFilename(input.filename) };
}
