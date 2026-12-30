/**
 * Files in chat, server side: permission to upload, the check of what arrived, and links to
 * read it. Shared by the visitor's routes and the inbox's.
 *
 * 1. `createUpload` records the file and returns where the browser may put it.
 * 2. `completeUpload` reads the stored bytes and accepts or rejects them.
 * 3. Sending a message links accepted files to it (lib/chat/messages.ts).
 */
import {
  attachmentKey,
  contentMatches,
  documentsAllowed,
  fileStore,
  FileTooLargeError,
  virusScanner,
  type FileStore,
} from '@chatninja/core';
import { Attachment, requireAccountId } from '@chatninja/db';
import type { AttachmentDocument, MessageDocument } from '@chatninja/db/models';
import {
  allowedExtensions,
  ConflictError,
  extensionOf,
  fileTypeOf,
  isImage,
  logger,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  NotFoundError,
  RateLimitedError,
  refusalReason,
  ValidationError,
  type AttachmentInfo,
  type UploadPolicy,
} from '@chatninja/shared';
import type { UploadTicket } from '@chatninja/shared/attachments/browser';
import { Types } from 'mongoose';
import { z } from 'zod';

const UNSENT_TTL_MS = 24 * 60 * 60_000;
const LINK_TTL_SECONDS = 3600;
/** Counted in MongoDB, not in memory: several web instances must share these limits. */
const VISITOR_LIMIT = { count: 20, windowMs: 10 * 60_000 };
const ACCOUNT_LIMIT = { count: 500, windowMs: 60 * 60_000 };

/** The one person who may finish and send an upload. */
export type Uploader = { visitorSid: string } | { uploadedBy: Types.ObjectId };

export const uploadRequestShape = {
  name: z.string().trim().min(1).max(255),
  size: z.number().int().min(0),
};

/** The attachment ids of a message being sent. */
export const attachmentIdsSchema = z
  .array(z.string().regex(/^[0-9a-f]{24}$/i))
  .max(MAX_ATTACHMENTS_PER_MESSAGE)
  .default([]);

/** Null while no storage is configured: the attach button is then hidden everywhere. */
export function uploadPolicy(): UploadPolicy | null {
  if (!fileStore()) return null;
  return {
    extensions: allowedExtensions({ documents: documentsAllowed() }),
    maxBytes: MAX_ATTACHMENT_BYTES,
    maxFiles: MAX_ATTACHMENTS_PER_MESSAGE,
  };
}

function requireStore(): { store: FileStore; policy: UploadPolicy } {
  const store = fileStore();
  const policy = uploadPolicy();
  if (!store || !policy) throw new NotFoundError('Sending files is not switched on');
  return { store, policy };
}

async function assertWithinLimits(botId: Types.ObjectId, uploader: Uploader): Promise<void> {
  const since = (windowMs: number) => ({ createdAt: { $gt: new Date(Date.now() - windowMs) } });
  const [byVisitor, byAccount] = await Promise.all([
    'visitorSid' in uploader
      ? Attachment.countDocuments({ botId, ...uploader, ...since(VISITOR_LIMIT.windowMs) })
      : 0,
    Attachment.countDocuments(since(ACCOUNT_LIMIT.windowMs)),
  ]);
  if (byVisitor >= VISITOR_LIMIT.count || byAccount >= ACCOUNT_LIMIT.count) {
    throw new RateLimitedError(600, 'Too many files in a short time. Please try again later.');
  }
}

export async function createUpload(options: {
  botId: Types.ObjectId;
  uploader: Uploader;
  name: string;
  size: number;
}): Promise<UploadTicket> {
  const { botId, uploader, name, size } = options;
  const { store, policy } = requireStore();
  const refusal = refusalReason(name, size, policy);
  const type = fileTypeOf(name);
  if (refusal !== null || !type) throw new ValidationError(refusal ?? 'Unknown file type');
  await assertWithinLimits(botId, uploader);

  const id = new Types.ObjectId();
  const fileKey = attachmentKey(requireAccountId('createUpload'), id.toHexString(), name);
  await Attachment.create([
    {
      _id: id,
      botId,
      ...uploader,
      fileKey,
      name,
      mime: type.mime,
      size,
      deleteAfter: new Date(Date.now() + UNSENT_TTL_MS),
    },
  ]);
  return { attachmentId: id.toHexString(), upload: store.createUpload(fileKey) };
}

/** Why the stored bytes are refused, or null when they are fine. */
async function inspect(name: string, bytes: Buffer): Promise<string | null> {
  if (bytes.byteLength === 0) return 'This file is empty.';
  if (!contentMatches(extensionOf(name), bytes)) {
    return 'This file is not what its name says it is, so it cannot be sent.';
  }
  const verdict = await virusScanner()?.scan(bytes, name);
  return verdict?.clean === false ? 'This file did not pass the virus scan.' : null;
}

export async function completeUpload(options: {
  botId: Types.ObjectId;
  uploader: Uploader;
  attachmentId: string;
}): Promise<AttachmentInfo> {
  const { store, policy } = requireStore();
  if (!Types.ObjectId.isValid(options.attachmentId)) throw new NotFoundError();
  const mine = {
    _id: new Types.ObjectId(options.attachmentId),
    botId: options.botId,
    ...options.uploader,
  };
  const row = await Attachment.findOne(mine).lean();
  if (!row) throw new NotFoundError();
  if (row.status === 'ready') return attachmentInfo(row);
  if (row.status !== 'pending') throw new ValidationError('This file cannot be sent.');

  let refusal: string | null;
  let size = 0;
  try {
    const bytes = await store.read(row.fileKey, policy.maxBytes);
    if (!bytes) throw new ConflictError('The upload did not finish. Please try again.');
    size = bytes.byteLength;
    refusal = await inspect(row.name, bytes);
  } catch (error) {
    if (!(error instanceof FileTooLargeError)) throw error;
    refusal = refusalReason(row.name, policy.maxBytes + 1, policy);
  }

  if (refusal !== null) {
    await Attachment.updateOne({ ...mine, status: 'pending' }, { $set: { status: 'rejected' } });
    // The worker tries again later if this fails; the sender only needs the reason.
    await store.remove(row.fileKey).catch((error: unknown) => {
      logger().warn({ err: error }, 'could not delete a rejected file');
    });
    throw new ValidationError(refusal);
  }
  await Attachment.updateOne({ ...mine, status: 'pending' }, { $set: { status: 'ready', size } });
  return attachmentInfo({ ...row, size });
}

export function attachmentInfo(
  row: Pick<AttachmentDocument, 'name' | 'mime' | 'size'> & { _id: Types.ObjectId },
): AttachmentInfo {
  return { id: row._id.toHexString(), name: row.name, mime: row.mime, size: row.size };
}

/** A link to one stored file. Images open in the page; everything else is a download. */
export function attachmentLink(
  file: { fileKey: string; mime: string },
  options: { download?: boolean } = {},
): string {
  return requireStore().store.downloadUrl(file.fileKey, {
    ttlSeconds: LINK_TTL_SECONDS,
    download: options.download === true || !isImage(file),
  });
}

/** For the widget, which has no session to fetch a file with: the links are in the message. */
export function visitorAttachments(
  message: Partial<Pick<MessageDocument, 'attachments'>>,
): (AttachmentInfo & { url: string | null })[] {
  const available = fileStore() !== null;
  return (message.attachments ?? []).map((file) => ({
    ...attachmentInfo(file),
    url: available ? attachmentLink(file) : null,
  }));
}
