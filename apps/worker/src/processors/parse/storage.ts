/**
 * The two seams this ticket deliberately does not implement: fetching the uploaded bytes
 * and scanning them.
 *
 * docs/05 § File parsing: "Size 20 MB; ClamAV scan before parse; stored in MinIO
 * `chatninja-files/{accountId}/{sourceId}/{filename}`". Both halves belong to E3's storage
 * wiring, so they are interfaces here and the integrator installs the real MinIO client and
 * the real ClamAV socket at worker start-up.
 *
 * Both default to throwing rather than to a permissive no-op. An unwired scanner that
 * returned `{ clean: true }` would silently parse unscanned bytes on every deploy where the
 * wiring was forgotten, which is exactly the failure the ClamAV requirement exists to
 * prevent; an unwired store that returned an empty buffer would mark perfectly good sources
 * as empty. A throw retries and then surfaces in the failed queue with a message that names
 * what is missing.
 */

/** docs/05 § File parsing. Enforced again here because the upload route is a separate epic. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

export interface FileStore {
  /** Reads the whole object at `fileKey` from the files bucket. */
  get(fileKey: string): Promise<Buffer>;
}

export interface ScanResult {
  clean: boolean;
  /** ClamAV's signature name, shown to the owner so "why was my file rejected" is answerable. */
  signature?: string | undefined;
}

export interface VirusScanner {
  scan(buffer: Buffer, filename: string): Promise<ScanResult>;
}

let installedStore: FileStore | undefined;
let installedScanner: VirusScanner | undefined;

export function setFileStore(store: FileStore | undefined): void {
  installedStore = store;
}

export function setVirusScanner(scanner: VirusScanner | undefined): void {
  installedScanner = scanner;
}

export function fileStore(): FileStore {
  if (!installedStore) {
    throw new Error(
      'No file store is installed, so the uploaded bytes cannot be read. Call setFileStore() ' +
        'with the MinIO client at worker start-up (docs/05 § File parsing).',
    );
  }
  return installedStore;
}

export function virusScanner(): VirusScanner {
  if (!installedScanner) {
    throw new Error(
      'No virus scanner is installed. docs/05 § File parsing requires a ClamAV scan before ' +
        'parse, so the file is not read. Call setVirusScanner() at worker start-up.',
    );
  }
  return installedScanner;
}
