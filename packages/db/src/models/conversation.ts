/**
 * docs/04-data-model.md § conversations — v1.0 slice (inbox fields land in E9–E11).
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { defineModel } from './registry';

export const CONVERSATION_CHANNELS = ['widget', 'hosted', 'api'] as const;
export const CONVERSATION_STATES = ['open', 'handoff', 'closed'] as const;

const conversationSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    botId: { type: Schema.Types.ObjectId, ref: 'Bot', required: true },
    channel: { type: String, enum: CONVERSATION_CHANNELS, required: true, default: 'widget' },
    visitorSid: { type: String, required: true, maxlength: 128 },
    identified: {
      type: new Schema(
        {
          externalId: { type: String, maxlength: 200 },
          email: { type: String, maxlength: 320 },
          verified: { type: Boolean, default: false },
        },
        { _id: false, tenancy: false },
      ),
      default: null,
    },
    state: { type: String, enum: CONVERSATION_STATES, required: true, default: 'open' },
    seqCounter: { type: Number, required: true, default: 0 },
    handoffAt: { type: Date, default: null },
    /** Visitor messages waiting for a person. Cleared when an agent reads or replies. */
    unreadForAgents: { type: Number, required: true, default: 0 },
    /**
     * The `seq` of the visitor message that armed the pending "nobody has replied" email, or
     * null when none is pending. One field is both the lock (one pending email per
     * conversation) and the cancel switch: a reply nulls it, and the delayed job sends only
     * while it still holds the seq the job was created for.
     */
    pendingAlertSeq: { type: Number, default: null },
    lastMessageAt: { type: Date, default: null },
    lastText: { type: String, maxlength: 500, default: null },
    summary: { type: String, default: null },
    pageUrl: { type: String, maxlength: 2048, default: null },
    locale: { type: String, maxlength: 16, default: null },
    identifiers: { type: [String], default: [] },
  },
  { timestamps: true, collection: 'conversations' },
);

conversationSchema.index(
  { botId: 1, visitorSid: 1 },
  { unique: true, name: 'botId_visitorSid_uniq' },
);
conversationSchema.index({ botId: 1, lastMessageAt: -1 }, { name: 'botId_lastMessageAt' });
conversationSchema.index(
  { accountId: 1, state: 1, lastMessageAt: -1 },
  { name: 'accountId_state_lastMessageAt' },
);

export type ConversationDocument = InferSchemaType<typeof conversationSchema>;
export const Conversation: Model<ConversationDocument> = defineModel<ConversationDocument>(
  'Conversation',
  conversationSchema,
);
export { conversationSchema };
