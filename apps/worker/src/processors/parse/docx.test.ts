/**
 * docs/05 § File parsing: "docx: `mammoth` → markdown."
 *
 * A `.docx` is an OOXML zip, so the fixture is built here — stored (uncompressed) entries,
 * which is a legal zip and keeps the test a text fixture rather than a checked-in binary
 * nobody can diff.
 */
import { crc32 } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { htmlToMarkdown, parseDocx } from './docx';

function storedZip(entries: [name: string, content: string][]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of entries) {
    const data = Buffer.from(content, 'utf8');
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBytes);

    offset += local.length + nameBytes.length + data.length;
  }

  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, directory, end]);
}

const CONTENT_TYPES =
  '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  '</Types>';

const RELS =
  '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
  '</Relationships>';

function docx(body: string): Buffer {
  const document =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${body}</w:body></w:document>`;

  return storedZip([
    ['[Content_Types].xml', CONTENT_TYPES],
    ['_rels/.rels', RELS],
    ['word/document.xml', document],
  ]);
}

const heading = (text: string) =>
  `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
const paragraph = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;

const input = (buffer: Buffer, filename = 'handbook.docx') => ({
  buffer,
  filename,
  mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
});

describe('parseDocx', () => {
  it('converts a Word document to markdown', async () => {
    const result = await parseDocx(
      input(docx(heading('Refund policy') + paragraph('Email support within 30 days.'))),
    );

    expect(result.error).toBeUndefined();
    expect(result.content).toBe('# Refund policy\n\nEmail support within 30 days.');
  });

  it('takes its title from the first heading, then from the filename', async () => {
    expect((await parseDocx(input(docx(heading('Refund policy'))))).title).toBe('Refund policy');
    expect(
      (await parseDocx(input(docx(paragraph('No heading here')), 'house-rules.docx'))).title,
    ).toBe('house rules');
  });

  it('reports a document with no text rather than producing an empty one', async () => {
    expect((await parseDocx(input(docx('')))).error).toBe('the document contains no text');
  });

  it('returns a readable error for something that is not a .docx', async () => {
    const result = await parseDocx(input(Buffer.from('plain text, renamed', 'utf8')));

    expect(result.content).toBe('');
    expect(result.error).toMatch(/^could not read the \.docx: /);
  });
});

describe('htmlToMarkdown', () => {
  it('keeps a table as rows', () => {
    // docs/05 § Chunking must "never split tables mid-row", which it cannot do if the
    // conversion has already flattened every cell into its own paragraph.
    const markdown = htmlToMarkdown(
      '<table><tr><th>Plan</th><th>Price</th></tr><tr><td>Pro</td><td>49</td></tr></table>',
    );

    expect(markdown).toBe('| Plan | Price |\n| --- | --- |\n| Pro | 49 |');
  });

  it('pads a short row so the columns stay aligned', () => {
    const markdown = htmlToMarkdown(
      '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>',
    );
    expect(markdown).toBe('| a | b |\n| --- | --- |\n| c |  |');
  });

  it('escapes a pipe inside a cell rather than letting it end the column', () => {
    expect(htmlToMarkdown('<table><tr><td>a|b</td></tr></table>')).toBe('| a\\|b |\n| --- |');
  });
});
