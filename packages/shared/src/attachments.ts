/**
 * The rules for files in a chat, shared by the server, the dashboard and the widget.
 *
 * No imports: the widget bundles this file, so it must not pull in zod or the logger.
 */
export type AttachmentKind = 'image' | 'document';

const FILE_TYPES: Record<string, { mime: string; kind: AttachmentKind }> = {
  jpg: { mime: 'image/jpeg', kind: 'image' },
  jpeg: { mime: 'image/jpeg', kind: 'image' },
  png: { mime: 'image/png', kind: 'image' },
  webp: { mime: 'image/webp', kind: 'image' },
  pdf: { mime: 'application/pdf', kind: 'document' },
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    kind: 'document',
  },
  txt: { mime: 'text/plain', kind: 'document' },
  md: { mime: 'text/markdown', kind: 'document' },
  csv: { mime: 'text/csv', kind: 'document' },
};

/** 10 MB, not the 20 MB of docs/16: Cloudinary's free plan refuses anything larger. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_MESSAGE = 5;

/** What a sender may attach right now. The server decides it and checks it again on upload. */
export interface UploadPolicy {
  extensions: string[];
  maxBytes: number;
  maxFiles: number;
}

export interface AttachmentInfo {
  id: string;
  name: string;
  mime: string;
  size: number;
}

export function allowedExtensions(options: { documents: boolean }): string[] {
  return Object.keys(FILE_TYPES).filter(
    (extension) => options.documents || FILE_TYPES[extension]?.kind === 'image',
  );
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

/** Decided by the extension: browsers disagree about the MIME type of .md and .csv. */
export function fileTypeOf(name: string): { mime: string; kind: AttachmentKind } | null {
  const extension = extensionOf(name);
  return Object.hasOwn(FILE_TYPES, extension) ? (FILE_TYPES[extension] ?? null) : null;
}

export function isImage(attachment: { mime: string }): boolean {
  return attachment.mime.startsWith('image/');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

/** Why this file cannot be attached, in words for the sender, or null when it can. */
export function refusalReason(name: string, size: number, policy: UploadPolicy): string | null {
  if (!policy.extensions.includes(extensionOf(name))) {
    const allowed = policy.extensions.filter((extension) => extension !== 'jpeg');
    return `This type of file cannot be sent. Allowed: ${allowed.join(', ').toUpperCase()}.`;
  }
  if (size === 0) return 'This file is empty.';
  if (size > policy.maxBytes) {
    return `This file is too large. The limit is ${formatBytes(policy.maxBytes)}.`;
  }
  return null;
}

/** "Sent a photo", for the places that show a message as one line of text. */
export function attachmentSummary(attachments: readonly { name: string; mime: string }[]): string {
  if (attachments.length === 0) return '';
  if (attachments.every(isImage)) {
    return attachments.length === 1 ? 'Sent a photo' : `Sent ${String(attachments.length)} photos`;
  }
  const names = attachments.map((attachment) => attachment.name).join(', ');
  return attachments.length === 1
    ? `Sent a file: ${names}`
    : `Sent ${String(attachments.length)} files: ${names}`;
}
