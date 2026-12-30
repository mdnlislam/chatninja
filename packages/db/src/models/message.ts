/**
 * docs/04-data-model.md § messages. `seq` is assigned by $inc on conversations.seqCounter.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

export const MESSAGE_FROM = ['visitor', 'ai', 'agent', 'system'] as const;
export const MESSAGE_TYPES = [
  'text',
  'file',
  'image',
  'card',
  'quick_replies',
  'form',
  'note',
] as const;

/** A copy of what a reader needs, so showing a conversation does not look up every file. */
const messageAttachmentSchema = new Schema(
  {
    /** The id of the row in `attachments`. */
    _id: { type: Schema.Types.ObjectId, required: true },
    fileKey: { type: String, required: true },
    name: { type: String, required: true },
    mime: { type: String, required: true },
    size: { type: Number, required: true },
  },
  { tenancy: false },
);

const messageSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    botId: { type: Schema.Types.ObjectId, ref: 'Bot', required: true },
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    seq: { type: Number, required: true },
    clientMsgId: { type: String, maxlength: 128, default: null },
    from: { type: String, enum: MESSAGE_FROM, required: true },
    /** The user who wrote an `agent` message. */
    authorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    type: { type: String, enum: MESSAGE_TYPES, required: true, default: 'text' },
    /** Empty only when the message is just files. */
    content: {
      type: String,
      default: '',
      required: function (this: { attachments?: unknown[] }): boolean {
        return (this.attachments?.length ?? 0) === 0;
      },
    },
    attachments: { type: [messageAttachmentSchema], default: [] },
  },
  { timestamps: true, collection: 'messages' },
);

messageSchema.index(
  { conversationId: 1, seq: 1 },
  { unique: true, name: 'conversationId_seq_uniq' },
);
messageSchema.index(
  { accountId: 1, clientMsgId: 1 },
  {
    unique: true,
    name: 'accountId_clientMsgId_uniq',
    // Sparse unique still indexes stored `null`, so only one untagged message
    // would be allowed per account. `$type: 'string'` is the sparse intent.
    partialFilterExpression: { clientMsgId: { $type: 'string' } },
  },
);
messageSchema.index({ content: 'text' }, { name: 'content_text' });

export type MessageDocument = InferSchemaType<typeof messageSchema>;
export const Message: Model<MessageDocument> = defineModel<MessageDocument>(
  'Message',
  messageSchema,
);
export { messageSchema };
