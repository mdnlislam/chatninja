/**
 * Every model E1 ships. Importing this module compiles them all, which is what the
 * meta-tests and the index drift test iterate over.
 *
 * Deferred to their owning epics, because a schema with no writer is dead code that
 * inflates the surface the tenancy meta-test must police: `licenses` (E7),
 * `conversation_events` (E9), `contacts`/`notes`/`macros`/`notifications`/
 * `importBatches` (v1.1), `tools`/`channels` (v1.2), `workspaces` (v1.3).
 */
export { Account, accountSchema, FEATURE_FLAGS, TIERS } from './account';
export type { AccountDocument, FeatureFlag, Tier } from './account';

export { AuditLog, auditLogSchema, ACTOR_TYPES } from './auditLog';
export type { AuditLogDocument } from './auditLog';

export {
  Bot,
  botSchema,
  BOT_E1_PATHS,
  BOT_STATUSES,
  BOT_STRICTNESS,
  BOT_TEMPLATES,
  DEFAULT_FALLBACK_TEXT,
  DEFAULT_REPLY_PROMISE,
  DEFAULT_WELCOME,
  DEFAULT_UNANSWERED_MINUTES,
  WIDGET_COLOR_MODES,
  WIDGET_LAUNCHER_SHAPES,
  WIDGET_POSITIONS,
} from './bot';
export type { BotDocument, BotStatus, BotStrictness, BotTemplate } from './bot';

export {
  Conversation,
  conversationSchema,
  CONVERSATION_CHANNELS,
  CONVERSATION_STATES,
} from './conversation';
export type { ConversationDocument } from './conversation';

export { Lead, leadSchema, LEAD_SOURCES } from './lead';
export type { LeadDocument, LeadSource } from './lead';

export { Message, messageSchema, MESSAGE_FEEDBACK, MESSAGE_FROM, MESSAGE_TYPES } from './message';
export type { MessageDocument, MessageFeedback } from './message';

export { Chunk, chunkSchema } from './chunk';
export type { ChunkDocument } from './chunk';

export { DataKey, dataKeySchema } from './dataKey';
export type { DataKeyDocument } from './dataKey';

export { CrawledDocument, documentSchema, DOCUMENT_STATUSES } from './document';
export type { DocumentDocument } from './document';

export { LoginToken, loginTokenSchema, TOKEN_PURPOSES } from './loginToken';
export type { LoginTokenDocument } from './loginToken';

export { Membership, membershipSchema } from './membership';
export type { MembershipDocument } from './membership';

export { ProviderKey, providerKeySchema, KEY_KINDS, KEY_STATUSES, PROVIDERS } from './providerKey';
export type { ProviderKeyDocument } from './providerKey';

export { Session, sessionSchema } from './session';
export type { SessionDocument } from './session';

export { Source, sourceSchema, SOURCE_SCHEDULES, SOURCE_STATUSES, SOURCE_TYPES } from './source';
export type { SourceDocument, SourceStatus, SourceType } from './source';

export { UsageEvent, usageEventSchema, USAGE_KINDS } from './usageEvent';
export type { UsageEventDocument } from './usageEvent';

export { User, userSchema } from './user';
export type { UserDocument } from './user';
