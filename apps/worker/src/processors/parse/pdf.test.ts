/**
 * docs/05 I3: "PDF with text → chunks with page markers; scanned PDF → error 'no text
 * layer'."
 *
 * Both PDFs are built here rather than committed as binary fixtures: the scanned case is
 * precisely "a structurally valid PDF whose pages contain no text operators", which is two
 * dictionaries to write and impossible to get subtly wrong the way a checked-in file
 * eventually does.
 */
import { describe, expect, it } from 'vitest';

import { NO_TEXT_LAYER, pageMarker, parsePdf } from './pdf';

/** A minimal PDF: objects are 1-indexed in order, with a generated xref table. */
function buildPdf(objects: string[], trailerExtra = ''): Buffer {
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];

  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailerExtra}>>\n`;
  pdf += `startxref\n${xref}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
}

function contentStream(text: string): string {
  const body = `BT /F1 24 Tf 72 700 Td (${text}) Tj ET`;
  return `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
}

const HELVETICA = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
const page = (contents: number) =>
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
  `/Resources << /Font << /F1 7 0 R >> >> /Contents ${contents} 0 R >>`;

const twoPagePdf = buildPdf(
  [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    page(5),
    page(6),
    contentStream('Refund policy'),
    contentStream('Contact support'),
    HELVETICA,
    '<< /Title (Support Handbook) >>',
  ],
  '/Info 8 0 R ',
);

/** Has text, but no Info dictionary to take a title from. */
const untitledPdf = buildPdf([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ' +
    '/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
  contentStream('Refunds are processed in five days'),
  HELVETICA,
]);

/** A scan: one real page, no text operators anywhere. */
const scannedPdf = buildPdf([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>',
]);

const input = (buffer: Buffer, filename = 'handbook.pdf') => ({
  buffer,
  filename,
  mime: 'application/pdf',
});

describe('parsePdf', () => {
  it('extracts every page behind its page marker', async () => {
    const result = await parsePdf(input(twoPagePdf));

    expect(result.error).toBeUndefined();
    expect(result.content).toBe('[page 1]\nRefund policy\n\n[page 2]\nContact support');
  });

  it('marks pages with a bracket tag, not a heading', () => {
    // docs/05 § Chunking splits on H1/H2/H3; a page number must not become a section.
    expect(pageMarker(3)).toBe('[page 3]');
    expect(pageMarker(3).startsWith('#')).toBe(false);
  });

  it('takes its title from the Info dictionary', async () => {
    expect((await parsePdf(input(twoPagePdf))).title).toBe('Support Handbook');
  });

  it('falls back to the filename when the PDF names no title', async () => {
    const result = await parsePdf(input(untitledPdf, 'refund-policy.pdf'));
    expect(result.title).toBe('refund policy');
  });

  it('fails a scanned PDF with exactly "no text layer"', async () => {
    const result = await parsePdf(input(scannedPdf));

    // docs/05 I3 asserts this string. An empty document would instead be reported ready and
    // then answer "I don't know" about a file the owner watched us accept.
    expect(result.error).toBe(NO_TEXT_LAYER);
    expect(result.error).toBe('no text layer');
    expect(result.content).toBe('');
  });

  it('returns a readable error for a file that is not a PDF at all', async () => {
    const result = await parsePdf(input(Buffer.from('not a pdf', 'utf8')));

    expect(result.content).toBe('');
    expect(result.error).toMatch(/^could not read the PDF: /);
  });
});
