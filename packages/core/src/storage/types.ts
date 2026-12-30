export interface FileStore {
  /** Where a browser may POST this one file, as a multipart form with these fields. */
  createUpload(key: string): { url: string; fields: Record<string, string> };
  /** The stored bytes, or null when nothing was uploaded. Throws FileTooLargeError. */
  read(key: string, maxBytes: number): Promise<Buffer | null>;
  /** A link that stops working after `ttlSeconds`. */
  downloadUrl(key: string, options: { ttlSeconds: number; download: boolean }): string;
  /** Succeeds when the file is already gone. */
  remove(key: string): Promise<void>;
}

export class FileTooLargeError extends Error {
  constructor() {
    super('The stored file is larger than allowed');
    this.name = 'FileTooLargeError';
  }
}
