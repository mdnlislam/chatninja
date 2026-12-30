/**
 * One uploaded file (docs/04-data-model.md § attachments).
 *
 * The row is written before the upload starts and is linked to a message when that message is
 * sent. Until then `deleteAfter` is set, and the worker removes the file and the row once it
 * has passed: an upload nobody sent does not stay in storage.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

/** `ready` means the server has read the file and accepted it; only those can be sent. */
export const ATTACHMENT_STATUSES = ['pending', 'ready', 'rejected', 'deleting'] as const;

const attachmentSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    botId: { type: Schema.Types.ObjectId, ref: 'Bot', required: true },
    /** Who uploaded it: exactly one of these two is set, and only they may send it. */
    visitorSid: { type: String, maxlength: 128, default: null },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    messageId: { type: Schema.Types.ObjectId, ref: 'Message', default: null },
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', default: null },
    fileKey: { type: String, required: true, maxlength: 400 },
    name: { type: String, required: true, maxlength: 255 },
    mime: { type: String, required: true, maxlength: 100 },
    /** As declared until `ready`, then as measured. */
    size: { type: Number, required: true },
    status: { type: String, enum: ATTACHMENT_STATUSES, required: true, default: 'pending' },
    deleteAfter: { type: Date, default: null },
  },
  { timestamps: true, collection: 'attachments' },
);

attachmentSchema.index({ accountId: 1, createdAt: -1 }, { name: 'accountId_createdAt' });
attachmentSchema.index(
  { botId: 1, visitorSid: 1, createdAt: -1 },
  { name: 'botId_visitorSid_createdAt' },
);
attachmentSchema.index({ deleteAfter: 1 }, { name: 'deleteAfter_1' });

export type AttachmentDocument = InferSchemaType<typeof attachmentSchema>;
export const Attachment: Model<AttachmentDocument> = defineModel<AttachmentDocument>(
  'Attachment',
  attachmentSchema,
);
export { attachmentSchema };
