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

export const WIDGET_POSITIONS = ['bottom-right', 'bottom-left'] as const;
export const WIDGET_COLOR_MODES = ['auto', 'light', 'dark'] as const;
export const WIDGET_LAUNCHER_SHAPES = ['circle', 'pill'] as const;

export const DEFAULT_WELCOME = 'Hi! How can we help? Send us a message and we will reply here.';
export const DEFAULT_REPLY_PROMISE = 'one business day';
export const DEFAULT_UNANSWERED_MINUTES = 5;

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
    allowedOrigins: { type: [String], default: [] },
    language: { type: String, default: 'auto', maxlength: 16 },

    /** The name and picture in the widget header. */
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
    welcome: { type: String, default: DEFAULT_WELCOME, maxlength: 2000 },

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
