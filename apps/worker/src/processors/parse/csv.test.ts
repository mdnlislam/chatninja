/**
 * docs/05 § File parsing fixes both the shape ("rows → 'col: value' lines grouped per row")
 * and the cap ("max 5,000 rows"). A spreadsheet is the format where a parsing slip is
 * invisible: every row still embeds, it is just labelled with the wrong column.
 */
import { describe, expect, it } from 'vitest';

import { MAX_CSV_ROWS, parseCsv, splitCsvRows } from './csv';

const csv = (text: string) =>
  parseCsv({ buffer: Buffer.from(text, 'utf8'), filename: 'plans.csv', mime: 'text/csv' });

describe('parseCsv', () => {
  it('renders each row as "col: value" lines, one group per row', () => {
    const result = csv('plan,price,seats\nPro,49,unlimited\nStarter,19,unlimited\n');

    expect(result.error).toBeUndefined();
    expect(result.content).toBe(
      ['plan: Pro', 'price: 49', 'seats: unlimited'].join('\n') +
        '\n\n' +
        ['plan: Starter', 'price: 19', 'seats: unlimited'].join('\n'),
    );
  });

  it('drops empty cells rather than emitting a header with nothing after it', () => {
    const result = csv('plan,price,notes\nPro,49,\n');
    expect(result.content).toBe('plan: Pro\nprice: 49');
  });

  it('labels a column the header does not name, instead of losing the value', () => {
    const result = csv('plan\nPro,49\n');
    expect(result.content).toBe('plan: Pro\ncolumn 2: 49');
  });

  it('caps at 5,000 rows', () => {
    const rows = Array.from({ length: MAX_CSV_ROWS + 250 }, (_, i) => `Plan ${i},${i}`);
    const result = csv(`plan,price\n${rows.join('\n')}\n`);

    expect(MAX_CSV_ROWS).toBe(5000);
    expect(result.content.split('\n\n')).toHaveLength(MAX_CSV_ROWS);
    expect(result.content).toContain('plan: Plan 4999');
    expect(result.content).not.toContain('plan: Plan 5000');
  });

  it('reports an empty file rather than producing an empty document', () => {
    expect(csv('').error).toBe('the CSV is empty');
    expect(csv('plan,price\n').error).toBe('the CSV has a header row but no data rows');
  });

  it('strips a BOM, so the first header is not named "﻿plan"', () => {
    expect(csv('﻿plan\nPro\n').content).toBe('plan: Pro');
  });
});

describe('splitCsvRows', () => {
  it('keeps a quoted delimiter in its field, so later columns stay aligned', () => {
    expect(splitCsvRows('plan,note\nPro,"Billed annually, in advance"\n')).toEqual([
      ['plan', 'note'],
      ['Pro', 'Billed annually, in advance'],
    ]);
  });

  it('keeps a quoted newline inside one field rather than starting a row', () => {
    expect(splitCsvRows('plan,note\nPro,"line one\nline two"\n')).toEqual([
      ['plan', 'note'],
      ['Pro', 'line one\nline two'],
    ]);
  });

  it('unescapes a doubled quote', () => {
    expect(splitCsvRows('note\n"He said ""hi"""\n')).toEqual([['note'], ['He said "hi"']]);
  });

  it('reads a last row that has no trailing newline', () => {
    expect(splitCsvRows('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('skips blank lines instead of emitting empty rows', () => {
    expect(splitCsvRows('a\n\n1\n\n')).toEqual([['a'], ['1']]);
  });
});
