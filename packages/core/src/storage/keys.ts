/**
 * Object keys in the files bucket. docs/05 § File parsing stores uploads at
 * `chatninja-files/{accountId}/{sourceId}/{filename}` — the bucket is `S3_BUCKET_FILES`,
 * so the key is the rest of that path.
 */

const MAX_FILENAME = 200;

/** Strips path separators and other control so a filename cannot escape its prefix. */
export function safeFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop()?.trim() || 'upload';
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+$/, 'upload');
  return cleaned.slice(0, MAX_FILENAME);
}

export function fileObjectKey(accountId: string, sourceId: string, filename: string): string {
  return `${accountId}/${sourceId}/${safeFilename(filename)}`;
}

export function sourcePrefix(accountId: string, sourceId: string): string {
  return `${accountId}/${sourceId}/`;
}
