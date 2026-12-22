/**
 * docs/04-data-model.md § messages. `seq` is assigned by $inc on conversations.seqCounter.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

export const MESSAGE_FROM = ['visitor', 'ai', 'agent', 'system'] as const;
export const MESSAGE_FEEDBACK = ['up', 'down'] as const;
export type MessageFeedback = (typeof MESSAGE_FEEDBACK)[number];

export const MESSAGE_TYPES = [
  'text',
  'file',
  'image',
  'card',
  'quick_replies',
  'form',
  'note',
] as const;

const citationSchema = new Schema(
  {
    chunkId: { type: String, required: true },
    documentId: { type: String, required: true },
    title: { type: String, default: null },
    url: { type: String, default: null },
    snippet: { type: String, required: true },
    score: { type: Number, required: true },
  },
  { _id: false, tenancy: false },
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
    content: { type: String, required: true, default: '' },
    citations: { type: [citationSchema], default: [] },
    model: { type: String, default: null },
    tokensIn: { type: Number, default: null },
    tokensOut: { type: Number, default: null },
    cacheHit: { type: Boolean, default: false },
    latencyMs: { type: Number, default: null },
    /** Thumbs on an AI answer (docs/08 § Features). Null until the visitor votes. */
    feedback: { type: String, enum: [...MESSAGE_FEEDBACK, null], default: null },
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
