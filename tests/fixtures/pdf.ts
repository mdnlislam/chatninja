/**
 * Minimal PDFs for docs/05 I3. Built here rather than checked in as binaries so the
 * scanned case stays exactly "a structurally valid PDF with no text operators".
 */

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

export const twoPagePdf = buildPdf(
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

/** A scan: one real page, no text operators anywhere. */
export const scannedPdf = buildPdf([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>',
]);
