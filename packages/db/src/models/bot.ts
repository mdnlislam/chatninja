/**
 * docs/04-data-model.md § bots — FROZEN E1 STUB.
 *
 * ┌─────────────────────────────────────────────────────────────────────────────┐
 * │ These six fields are frozen. E3 (ingestion) and E6 (dashboard) own the full  │
 * │ model and may only *add* paths — never rename or repurpose one of these.     │
 * │ models.meta.test.ts asserts this exact path set, so widening it here fails   │
 * │ the build. Recorded in DECISIONS-LOG.md.                                     │
 * └─────────────────────────────────────────────────────────────────────────────┘
 *
 * Why a stub exists at all: S2 is "cross-tenant fuzz on every route", and `bots` is the
 * only E1 resource with a compound-unique-per-tenant key, `(accountId, slug)`. That shape
 * is the classic cross-tenant leak — handler code looks a bot up by slug alone while
 * resolving a collision — so without it the S2 gate would never exercise the bug it
 * exists to catch.
 */
import { Schema, type InferSchemaType, type Model } from 'mongoose';

import { optionalEncryptedPath } from '../schemas/encrypted';

import { defineModel } from './registry';

export const BOT_STATUSES = ['draft', 'published', 'archived'] as const;
export type BotStatus = (typeof BOT_STATUSES)[number];

export const BOT_STRICTNESS = ['strict', 'balanced', 'permissive'] as const;
export type BotStrictness = (typeof BOT_STRICTNESS)[number];

/** docs/09 § Bots: the create flow opens on a template picker. */
export const BOT_TEMPLATES = ['support', 'sales', 'docs', 'ecommerce', 'custom'] as const;
export type BotTemplate = (typeof BOT_TEMPLATES)[number];

export const WIDGET_POSITIONS = ['bottom-right', 'bottom-left'] as const;
export const WIDGET_COLOR_MODES = ['auto', 'light', 'dark'] as const;
export const WIDGET_LAUNCHER_SHAPES = ['circle', 'pill'] as const;

export const DEFAULT_WELCOME = 'Hi! Ask me anything about this site.';
export const DEFAULT_REPLY_PROMISE = 'one business day';
export const DEFAULT_UNANSWERED_MINUTES = 5;

export const DEFAULT_FALLBACK_TEXT =
  "I don't have that in my knowledge base yet. Ask me something about this site, or I can connect you with a person.";

/** The frozen path set. models.meta.test.ts compares against this. */
export const BOT_E1_PATHS = [
  '_id',
  'accountId',
  'name',
  'slug',
  'status',
  'createdAt',
  'updatedAt',
  '__v',
] as const;

const botSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, lowercase: true, trim: true, maxlength: 60 },
    status: { type: String, enum: BOT_STATUSES, required: true, default: 'draft' },
    chatKeyId: { type: Schema.Types.ObjectId, ref: 'ProviderKey', default: null },
    embeddingKeyId: { type: Schema.Types.ObjectId, ref: 'ProviderKey', default: null },
    provider: { type: String, default: 'openai', maxlength: 40 },
    model: { type: String, default: 'gpt-4o-mini', maxlength: 120 },
    embeddingModel: { type: String, default: 'text-embedding-3-small', maxlength: 120 },
    temperature: { type: Number, default: 0.3 },
    systemPrompt: { type: String, default: '', maxlength: 20_000 },
    strictness: { type: String, enum: BOT_STRICTNESS, required: true, default: 'balanced' },
    fallbackText: { type: String, default: DEFAULT_FALLBACK_TEXT, maxlength: 2000 },
    cache: {
      type: new Schema(
        {
          enabled: { type: Boolean, default: true },
          ttlHours: { type: Number, default: 24 },
        },
        { _id: false, tenancy: false },
      ),
      default: () => ({}),
    },
    /** Bumped on every source ready so the answer cache (docs/06) cannot serve stale chunks. */
    contentVersion: { type: Number, required: true, default: 0 },
    allowedOrigins: { type: [String], default: [] },
    language: { type: String, default: 'auto', maxlength: 16 },

    /* ── Behavior (docs/09 § Bot workspace → Behavior) ─────────────────────────────── */
    template: { type: String, enum: BOT_TEMPLATES, required: true, default: 'support' },
    persona: {
      type: new Schema(
        {
          name: { type: String, default: '', maxlength: 80 },
          avatarUrl: { type: String, default: '', maxlength: 2048 },
        },
        { _id: false, tenancy: false },
      ),
      default: () => ({}),
    },
    guardrails: {
      type: new Schema(
        {
          /*
           * docs/06 § Strictness runs the classifier ONLY when this array is non-empty,
           * because it costs the customer a provider call per turn.
           */
          blockedTopics: { type: [String], default: [] },
          noCompetitors: { type: Boolean, default: false },
          noLegalMedical: { type: Boolean, default: false },
        },
        { _id: false, tenancy: false },
      ),
      default: () => ({}),
    },
    /**
     * False, the default, is plain live chat: visitor messages are stored for a person and
     * no provider call is ever made, so no AI key is needed (docs/12 § States).
     */
    aiEnabled: { type: Boolean, default: false },
    welcome: { type: String, default: DEFAULT_WELCOME, maxlength: 2000 },
    suggested: { type: [String], default: [] },

    /* ── Widget (docs/08 § Rendering, docs/09 § Embed) ─────────────────────────────── */
    /**
     * Starter keeps the badge. This is a *display* flag, never a gate: CLAUDE.md rule 2
     * forbids metering by branding, so an account without `badge_removal` simply cannot
     * flip it — the bot itself is never degraded.
     */
    badgeVisible: { type: Boolean, default: true },
    theme: {
      type: new Schema(
        {
          accent: { type: String, default: '#4f46e5', maxlength: 32 },
          mode: { type: String, enum: WIDGET_COLOR_MODES, default: 'auto' },
          position: { type: String, enum: WIDGET_POSITIONS, default: 'bottom-right' },
          offsetX: { type: Number, default: 20, min: 0, max: 200 },
          offsetY: { type: Number, default: 20, min: 0, max: 200 },
          launcher: { type: String, enum: WIDGET_LAUNCHER_SHAPES, default: 'circle' },
          launcherLabel: { type: String, default: '', maxlength: 40 },
          zIndex: { type: Number, default: 2_147_483_000 },
          hideOnMobile: { type: Boolean, default: false },
        },
        { _id: false, tenancy: false },
      ),
      default: () => ({}),
    },

    /* ── Handoff (docs/10-handoff-v1.md) ───────────────────────────────────────────── */
    handoff: {
      type: new Schema(
        {
          triggers: {
            type: new Schema(
              {
                onRequest: { type: Boolean, default: true },
                onDoubleFallback: { type: Boolean, default: true },
                keywords: { type: [String], default: [] },
              },
              { _id: false, tenancy: false },
            ),
            default: () => ({}),
          },
          /**
           * Whether a Slack webhook is configured. The URL itself is a bearer credential
           * and lives in `slackWebhookSecret` below, encrypted and `select: false`; this
           * boolean is what the dashboard reads to render "connected".
           */
          slackEnabled: { type: Boolean, default: false },
          emails: { type: [String], default: [] },
          contactFormEnabled: { type: Boolean, default: true },
          replyPromise: { type: String, default: DEFAULT_REPLY_PROMISE, maxlength: 120 },
          /** Email the team when a visitor has waited this long for a person (docs/12 § Notifications). */
          unanswered: {
            type: new Schema(
              {
                enabled: { type: Boolean, default: true },
                afterMinutes: {
                  type: Number,
                  default: DEFAULT_UNANSWERED_MINUTES,
                  min: 1,
                  max: 1440,
                },
              },
              { _id: false, tenancy: false },
            ),
            default: () => ({}),
          },
        },
        { _id: false, tenancy: false },
      ),
      default: () => ({}),
    },
    /**
     * A Slack incoming-webhook URL is a credential: anyone holding it can post into the
     * customer's workspace. docs/04 lists it as a plain field on `bots`; it is stored
     * encrypted here instead, through the same account DEK as every other secret, and the
     * S1 meta-test polices the path by name. Recorded in DECISIONS-LOG.md.
     */
    slackWebhookSecret: optionalEncryptedPath(),

    /* ── Operational (docs/09 § Bot workspace → Settings) ──────────────────────────── */
    rateLimit: {
      type: new Schema(
        { perVisitorPer10m: { type: Number, default: 20, min: 1, max: 500 } },
        { _id: false, tenancy: false },
      ),
      default: () => ({}),
    },
    /** Denormalized ingestion totals, summed from `sources` when one reaches `ready`. */
    stats: {
      type: new Schema(
        {
          characters: { type: Number, default: 0 },
          pages: { type: Number, default: 0 },
          chunks: { type: Number, default: 0 },
        },
        { _id: false, tenancy: false },
      ),
      default: () => ({}),
    },
  },
  { timestamps: true, collection: 'bots' },
);

botSchema.set('toJSON', {
  transform(_doc, ret: Record<string, unknown>) {
    delete ret['slackWebhookSecret'];
    delete ret['__v'];
    return ret;
  },
});

/*
 * Indexes are declared here AND created in packages/db/migrations. The names must match
 * exactly: indexes.int.test.ts runs every migration against a clean database and then
 * asserts Model.diffIndexes() reports nothing missing and nothing extra, which is what
 * stops the two from silently separating over twenty epics.
 */
botSchema.index({ accountId: 1, slug: 1 }, { unique: true, name: 'accountId_slug_uniq' });
botSchema.index({ accountId: 1, status: 1 }, { name: 'accountId_status' });

export type BotDocument = InferSchemaType<typeof botSchema>;
export const Bot: Model<BotDocument> = defineModel<BotDocument>('Bot', botSchema);
export { botSchema };
