/**
 * Request shapes for the bots API.
 *
 * Every bound mirrors the matching `maxlength`/`min`/`max` in packages/db/src/models/bot.ts,
 * so a body that passes validation here cannot then fail Mongoose validation with a 500.
 *
 * The update schema is a flat, fully-optional patch rather than a partial deep merge: a
 * nested object the caller sends REPLACES the stored one. A merge would make "clear every
 * suggested question" and "leave the suggested questions alone" the same request.
 */
import { BOT_STATUSES, BOT_STRICTNESS, BOT_TEMPLATES, PROVIDERS } from '@chatninja/db/models';
import { z } from 'zod';

export const botParamsSchema = z.object({ id: z.string() });
export type BotParams = z.infer<typeof botParamsSchema>;

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9-]+$/, 'Use lowercase letters, digits and hyphens');

/** A 24-char hex ObjectId, or null to disconnect the key. */
const keyRef = z
  .string()
  .regex(/^[0-9a-f]{24}$/i, 'Not a key id')
  .nullable();

/**
 * An origin, not a URL: scheme + host + optional port and nothing else. A stored value with
 * a path would silently never match `request.headers.get('origin')`, so it is rejected at
 * the door rather than becoming a widget that mysteriously shows nothing (W5).
 */
const origin = z
  .string()
  .trim()
  .max(300)
  .refine((value) => {
    if (value === '*') return true;
    try {
      const url = new URL(value);
      return `${url.protocol}//${url.host}` === value.replace(/\/$/, '');
    } catch {
      return false;
    }
  }, 'Use a bare origin such as https://example.com');

const themeSchema = z.object({
  accent: z
    .string()
    .trim()
    .regex(/^#[0-9a-f]{6}$/i, 'Use a hex colour such as #4f46e5'),
  mode: z.enum(['auto', 'light', 'dark']),
  position: z.enum(['bottom-right', 'bottom-left']),
  offsetX: z.number().int().min(0).max(200),
  offsetY: z.number().int().min(0).max(200),
  launcher: z.enum(['circle', 'pill']),
  launcherLabel: z.string().trim().max(40),
  zIndex: z.number().int().min(0).max(2_147_483_647),
  hideOnMobile: z.boolean(),
});

const guardrailsSchema = z.object({
  blockedTopics: z.array(z.string().trim().min(1).max(120)).max(20),
  noCompetitors: z.boolean(),
  noLegalMedical: z.boolean(),
});

const handoffSchema = z.object({
  triggers: z.object({
    onRequest: z.boolean(),
    onDoubleFallback: z.boolean(),
    keywords: z.array(z.string().trim().min(1).max(80)).max(30),
  }),
  emails: z.array(z.email().max(320)).max(20),
  contactFormEnabled: z.boolean(),
  replyPromise: z.string().trim().min(1).max(120),
  /** Optional so an API client written before it existed keeps working. */
  unanswered: z
    .object({ enabled: z.boolean(), afterMinutes: z.number().int().min(1).max(1440) })
    .optional(),
});

export const createBotSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug,
  template: z.enum([...BOT_TEMPLATES]).optional(),
  provider: z.enum([...PROVIDERS]).optional(),
  model: z.string().trim().min(1).max(120).optional(),
  embeddingModel: z.string().trim().min(1).max(120).optional(),
  chatKeyId: keyRef.optional(),
  embeddingKeyId: keyRef.optional(),
  status: z.enum([...BOT_STATUSES]).optional(),
});

export const updateBotSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    slug,
    status: z.enum([...BOT_STATUSES]),

    chatKeyId: keyRef,
    embeddingKeyId: keyRef,
    provider: z.enum([...PROVIDERS]),
    model: z.string().trim().min(1).max(120),
    embeddingModel: z.string().trim().min(1).max(120),
    temperature: z.number().min(0).max(2),

    template: z.enum([...BOT_TEMPLATES]),
    systemPrompt: z.string().max(20_000),
    persona: z.object({
      name: z.string().trim().max(80),
      avatarUrl: z.union([z.url().max(2048), z.literal('')]),
    }),
    strictness: z.enum([...BOT_STRICTNESS]),
    fallbackText: z.string().trim().min(1).max(2000),
    guardrails: guardrailsSchema,
    aiEnabled: z.boolean(),
    welcome: z.string().trim().max(2000),
    suggested: z.array(z.string().trim().min(1).max(200)).max(6),
    language: z.string().trim().min(2).max(16),

    badgeVisible: z.boolean(),
    theme: themeSchema,
    allowedOrigins: z.array(origin).max(50),

    handoff: handoffSchema,
    /** Empty string clears the stored webhook; omitted leaves it untouched. */
    slackWebhookUrl: z.union([
      z.literal(''),
      z
        .url()
        .max(2048)
        .refine(
          (value) => value.startsWith('https://hooks.slack.com/'),
          'Use a Slack incoming-webhook URL (https://hooks.slack.com/…)',
        ),
    ]),

    cache: z.object({ enabled: z.boolean(), ttlHours: z.number().int().min(1).max(720) }),
    rateLimit: z.object({ perVisitorPer10m: z.number().int().min(1).max(500) }),
  })
  .partial();

export type CreateBotInput = z.infer<typeof createBotSchema>;
export type UpdateBotInput = z.infer<typeof updateBotSchema>;
