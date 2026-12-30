/// <reference lib="dom" />
/**
 * Uploading from a browser, used by both the widget (Preact) and the inbox (React).
 *
 * The bytes go straight to storage with a short-lived permission from our server, because the
 * host caps request bodies well below the size of a phone photo.
 */
import {
  extensionOf,
  fileTypeOf,
  isImage,
  refusalReason,
  type AttachmentInfo,
  type UploadPolicy,
} from './attachments';

const MAX_IMAGE_EDGE = 2560;
/** Before shrinking. Beyond this, decoding can crash a phone's browser tab. */
const MAX_SOURCE_IMAGE_BYTES = 50 * 1024 * 1024;

export interface UploadTicket {
  attachmentId: string;
  upload: { url: string; fields: Record<string, string> };
}

/** The two calls to our own API; the widget and the inbox authenticate them differently. */
export interface UploadApi {
  createTicket(file: { name: string; size: number }): Promise<UploadTicket>;
  complete(attachmentId: string): Promise<AttachmentInfo>;
}

export class UploadError extends Error {
  /** False when the file itself is the problem, so trying again cannot help. */
  readonly retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = 'UploadError';
    this.retryable = retryable;
  }
}

const EXTENSION_FOR_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/**
 * Redraws the image, at most 2560 px on its long edge. Redrawing also drops the metadata,
 * which on a phone photo includes where it was taken (docs/16: EXIF stripped from images).
 */
async function redrawImage(file: File, mime: string): Promise<File> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new UploadError('This image could not be read.', false);

  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.9));
  if (!blob) throw new UploadError('This image could not be read.', false);

  // Safari cannot write WebP and returns a PNG instead, so the name follows the result.
  const stem = file.name.slice(0, file.name.lastIndexOf('.'));
  const name = blob.type === mime ? file.name : `${stem}.${EXTENSION_FOR_MIME[blob.type] ?? 'png'}`;
  return new File([blob], name, { type: blob.type });
}

async function prepareFile(file: File, policy: UploadPolicy): Promise<File> {
  const type = fileTypeOf(file.name);
  const image = type?.kind === 'image';
  const early = refusalReason(file.name, file.size, {
    ...policy,
    maxBytes: image ? MAX_SOURCE_IMAGE_BYTES : policy.maxBytes,
  });
  if (early !== null) throw new UploadError(early, false);
  if (!type || !image) return file;

  const redrawn = await redrawImage(file, type.mime);
  const late = refusalReason(redrawn.name, redrawn.size, policy);
  if (late !== null) throw new UploadError(late, false);
  return redrawn;
}

/** XMLHttpRequest because fetch cannot report upload progress. */
function postToStorage(
  upload: UploadTicket['upload'],
  file: File,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const failed = (): void =>
      reject(new UploadError('The upload did not finish. Please try again.', true));
    const request = new XMLHttpRequest();
    request.open('POST', upload.url);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : failed());
    request.onerror = failed;
    request.onabort = failed;
    signal.addEventListener('abort', () => request.abort());

    const form = new FormData();
    for (const [name, value] of Object.entries(upload.fields)) form.append(name, value);
    form.append('file', file);
    if (signal.aborted) failed();
    else request.send(form);
  });
}

export interface QueuedUpload {
  key: string;
  name: string;
  status: 'uploading' | 'ready' | 'failed';
  progress: number;
  error: string | null;
  retryable: boolean;
  /** A local picture of the image, so it shows before anything has been uploaded. */
  previewUrl: string | null;
  attachment: AttachmentInfo | null;
}

export type ReadyAttachment = AttachmentInfo & { previewUrl: string | null };

let keyCounter = 0;

/** The files waiting in a composer. Each starts uploading as soon as it is added. */
export class UploadQueue {
  private items: QueuedUpload[] = [];
  private readonly sources = new Map<string, { file: File; abort: AbortController }>();

  constructor(
    private readonly options: {
      policy: UploadPolicy;
      api: UploadApi;
      onChange: (items: QueuedUpload[]) => void;
    },
  ) {}

  /** Returns why some files were left out, or null when all were taken. */
  add(files: readonly File[]): string | null {
    const { maxFiles } = this.options.policy;
    const accepted = files.slice(0, Math.max(0, maxFiles - this.items.length));
    for (const file of accepted) {
      const key = `u${String(++keyCounter)}`;
      this.items.push({
        key,
        name: file.name,
        status: 'uploading',
        progress: 0,
        error: null,
        retryable: false,
        previewUrl: isImage({ mime: file.type }) ? URL.createObjectURL(file) : null,
        attachment: null,
      });
      this.start(key, file);
    }
    this.emit();
    return accepted.length < files.length
      ? `You can send up to ${String(maxFiles)} files in one message.`
      : null;
  }

  retry(key: string): void {
    const source = this.sources.get(key);
    if (!source) return;
    this.patch(key, { status: 'uploading', progress: 0, error: null });
    this.start(key, source.file);
  }

  remove(key: string): void {
    this.sources.get(key)?.abort.abort();
    this.sources.delete(key);
    const item = this.items.find((entry) => entry.key === key);
    if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
    this.items = this.items.filter((entry) => entry.key !== key);
    this.emit();
  }

  /** Hands over the uploaded files for sending. Failed ones stay, so they are not lost. */
  take(): ReadyAttachment[] {
    const ready: ReadyAttachment[] = [];
    for (const { key, attachment, previewUrl } of this.items) {
      if (!attachment) continue;
      ready.push({ ...attachment, previewUrl });
      this.sources.delete(key);
    }
    this.items = this.items.filter((entry) => entry.attachment === null);
    this.emit();
    return ready;
  }

  private start(key: string, file: File): void {
    const abort = new AbortController();
    this.sources.set(key, { file, abort });
    this.upload(key, file, abort.signal).then(
      (attachment) => this.patch(key, { status: 'ready', progress: 1, attachment }),
      (error: unknown) =>
        this.patch(key, {
          status: 'failed',
          error: error instanceof UploadError ? error.message : 'Could not upload this file.',
          retryable: !(error instanceof UploadError) || error.retryable,
        }),
    );
  }

  private async upload(key: string, file: File, signal: AbortSignal): Promise<AttachmentInfo> {
    const { api, policy } = this.options;
    const prepared = await prepareFile(file, policy);
    const ticket = await api.createTicket({ name: prepared.name, size: prepared.size });
    await postToStorage(
      ticket.upload,
      prepared,
      (progress) => this.patch(key, { progress }),
      signal,
    );
    return api.complete(ticket.attachmentId);
  }

  /** Does nothing for a file that has been removed meanwhile. */
  private patch(key: string, change: Partial<QueuedUpload>): void {
    if (!this.items.some((item) => item.key === key)) return;
    this.items = this.items.map((item) => (item.key === key ? { ...item, ...change } : item));
    this.emit();
  }

  private emit(): void {
    this.options.onChange([...this.items]);
  }
}

/** The `accept` value for a file input. Naming image types makes a phone offer its camera. */
export function acceptAttribute(policy: UploadPolicy): string {
  const mimes = policy.extensions.map((extension) => fileTypeOf(`x.${extension}`)?.mime ?? '');
  const dotted = policy.extensions.map((extension) => `.${extension}`);
  return [...new Set([...mimes.filter(Boolean), ...dotted])].join(',');
}

/** Files in a paste. Copied spreadsheet cells carry a picture as well as text: text wins. */
export function pastedFiles(data: DataTransfer | null): File[] {
  if (data?.types.includes('text/plain')) return [];
  return [...(data?.files ?? [])].filter((file) => extensionOf(file.name) !== '');
}
