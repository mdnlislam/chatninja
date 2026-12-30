/**
 * Whether a file's bytes are what its extension says. A renamed .exe fails here, whatever the
 * browser claimed about it.
 */
const startsWith = (bytes: Buffer, signature: readonly number[], offset = 0): boolean =>
  signature.every((byte, index) => bytes[offset + index] === byte);

const ascii = (text: string): number[] => [...Buffer.from(text, 'latin1')];

/** A .docx is a ZIP archive; its entry names are readable without unpacking it. */
function isDocx(bytes: Buffer): boolean {
  return (
    startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) &&
    bytes.includes('[Content_Types].xml') &&
    bytes.includes('word/document.xml') &&
    !bytes.includes('vbaProject.bin')
  );
}

export function contentMatches(extension: string, bytes: Buffer): boolean {
  switch (extension) {
    case 'jpg':
    case 'jpeg':
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case 'png':
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'webp':
      return startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8);
    case 'pdf':
      return startsWith(bytes, ascii('%PDF-'));
    case 'docx':
      return isDocx(bytes);
    case 'txt':
    case 'md':
    case 'csv':
      // Text has no signature, but no text encoding we accept contains a zero byte.
      return !bytes.includes(0);
    default:
      return false;
  }
}
