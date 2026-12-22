/**
 * CSV to retrievable prose.
 *
 * docs/05 § File parsing: "csv: rows → 'col: value' lines grouped per row, max 5,000 rows."
 *
 * The shape is what makes a spreadsheet answerable at all. A raw comma-separated line
 * embeds as a bag of values with no idea which column each belongs to, so a question like
 * "what is the refund window on the Pro plan" has nothing to match; one `col: value` line
 * per cell restates the header next to every value, and grouping by row keeps a record
 * together so the chunker (docs/05 § Chunking, "never split tables mid-row") can keep it
 * that way.
 */
import { decodeText } from './plain';
import type { FileInput, ParsedFile } from './types';

/** docs/05 § File parsing. A bigger file parses its first 5,000 rows rather than failing. */
export const MAX_CSV_ROWS = 5000;

/**
 * RFC 4180 fields: quoted values may contain the delimiter, newlines, and `""` for a
 * literal quote. Written out rather than split on `,` because a price list with
 * `"Pro, annual"` in it would otherwise shift every column after it by one and label every
 * value with the wrong header — silently, and for the whole file.
 */
export function splitCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let started = false;

  const endField = (): void => {
    row.push(field);
    field = '';
  };
  const endRow = (): void => {
    endField();
    rows.push(row);
    row = [];
    started = false;
  };

  for (let index = 0; index < text.length; index += 1) {
    // charAt, not indexing: it is typed `string`, so the accumulator below stays a string
    // under noUncheckedIndexedAccess without a non-null assertion on every character.
    const char = text.charAt(index);
    started = true;

    if (quoted) {
      if (char !== '"') {
        field += char;
      } else if (text.charAt(index + 1) === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = false;
      }
      continue;
    }

    if (char === '"') quoted = true;
    else if (char === ',') endField();
    else if (char === '\n') endRow();
    else field += char;
  }

  // A file ending in a newline has already closed its last row; anything else has not.
  if (started || field.length > 0) endRow();

  return rows.filter((entry) => entry.some((cell) => cell.trim().length > 0));
}

function columnName(header: string[], index: number): string {
  const name = header[index]?.trim();
  // A row wider than the header still carries data; labelling it by position beats dropping it.
  return name !== undefined && name.length > 0 ? name : `column ${index + 1}`;
}

export function parseCsv(input: FileInput): ParsedFile {
  const rows = splitCsvRows(decodeText(input.buffer));
  const header = rows[0];
  if (!header) return { content: '', error: 'the CSV is empty' };

  const body = rows.slice(1, MAX_CSV_ROWS + 1);
  if (body.length === 0) {
    return { content: '', error: 'the CSV has a header row but no data rows' };
  }

  const groups = body.map((row) =>
    row
      .map((cell, index) => ({ name: columnName(header, index), value: cell.trim() }))
      // An empty cell would contribute "plan: " — a header with nothing to say about it,
      // which only dilutes the row's embedding.
      .filter((cell) => cell.value.length > 0)
      .map((cell) => `${cell.name}: ${cell.value}`)
      .join('\n'),
  );

  const content = groups.filter((group) => group.length > 0).join('\n\n');
  if (content.length === 0) return { content: '', error: 'the CSV has no non-empty cells' };

  return { content };
}
