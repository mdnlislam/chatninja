/**
 * The two wire shapes of a bot.
 *
 * `serializeBot` is the dashboard's: every field the Behavior, Embed, Handoff and Settings
 * tabs edit. It is only ever reached through a permissioned route.
 *
 * `publicBotConfig` is the widget's, and the split is a security boundary, not a
 * convenience. Everything in it is served to any visitor on an allowed origin, so it
 * carries presentation and nothing else — no key ids, no prompt, no guardrails, no email
 * list, no origin allow-list (a visitor who can read the response is already on an allowed
 * origin, and echoing the list would hand an attacker the exact string to spoof).
 */
import type { BotDocument } from '@chatninja/db/models';
import type { Types } from 'mongoose';

export type BotRecord = BotDocument & { _id: Types.ObjectId };

const id = (value: Types.ObjectId | null | undefined): string | null =>
  value ? String(value) : null;

export interface SerializedBot {
  id: string;
  name: string;
  slug: string;
  status: string;
  chatKeyId: string | null;
  embeddingKeyId: string | null;
  provider: string;
  model: string;
  embeddingModel: string;
  temperature: number;
  template: string;
  systemPrompt: string;
  persona: { name: string; avatarUrl: string };
  strictness: string;
  fallbackText: string;
  guardrails: { blockedTopics: string[]; noCompetitors: boolean; noLegalMedical: boolean };
  aiEnabled: boolean;
  welcome: string;
  suggested: string[];
  language: string;
  badgeVisible: boolean;
  theme: Record<string, unknown>;
  allowedOrigins: string[];
  handoff: {
    triggers: { onRequest: boolean; onDoubleFallback: boolean; keywords: string[] };
    slackEnabled: boolean;
    emails: string[];
    contactFormEnabled: boolean;
    replyPromise: string;
    unanswered: { enabled: boolean; afterMinutes: number };
  };
  cache: { enabled: boolean; ttlHours: number };
  rateLimit: { perVisitorPer10m: number };
  stats: { characters: number; pages: number; chunks: number };
  contentVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export function serializeBot(bot: BotRecord): SerializedBot {
  return {
    id: bot._id.toHexString(),
    name: bot.name,
    slug: bot.slug,
    status: bot.status,
    chatKeyId: id(bot.chatKeyId),
    embeddingKeyId: id(bot.embeddingKeyId),
    provider: bot.provider ?? 'openai',
    model: bot.model ?? 'gpt-4o-mini',
    embeddingModel: bot.embeddingModel ?? 'text-embedding-3-small',
    temperature: bot.temperature ?? 0.3,
    template: bot.template ?? 'support',
    systemPrompt: bot.systemPrompt ?? '',
    persona: {
      name: bot.persona?.name ?? '',
      avatarUrl: bot.persona?.avatarUrl ?? '',
    },
    strictness: bot.strictness ?? 'balanced',
    fallbackText: bot.fallbackText ?? '',
    guardrails: {
      blockedTopics: bot.guardrails?.blockedTopics ?? [],
      noCompetitors: bot.guardrails?.noCompetitors ?? false,
      noLegalMedical: bot.guardrails?.noLegalMedical ?? false,
    },
    aiEnabled: bot.aiEnabled === true,
    welcome: bot.welcome ?? '',
    suggested: bot.suggested ?? [],
    language: bot.language ?? 'auto',
    badgeVisible: bot.badgeVisible !== false,
    theme: { ...(bot.theme ?? {}) },
    allowedOrigins: bot.allowedOrigins ?? [],
    handoff: {
      triggers: {
        onRequest: bot.handoff?.triggers?.onRequest !== false,
        onDoubleFallback: bot.handoff?.triggers?.onDoubleFallback !== false,
        keywords: bot.handoff?.triggers?.keywords ?? [],
      },
      slackEnabled: bot.handoff?.slackEnabled === true,
      emails: bot.handoff?.emails ?? [],
      contactFormEnabled: bot.handoff?.contactFormEnabled !== false,
      replyPromise: bot.handoff?.replyPromise ?? 'one business day',
      unanswered: {
        enabled: bot.handoff?.unanswered?.enabled !== false,
        afterMinutes: bot.handoff?.unanswered?.afterMinutes ?? 5,
      },
    },
    cache: {
      enabled: bot.cache?.enabled !== false,
      ttlHours: bot.cache?.ttlHours ?? 24,
    },
    rateLimit: { perVisitorPer10m: bot.rateLimit?.perVisitorPer10m ?? 20 },
    stats: {
      characters: bot.stats?.characters ?? 0,
      pages: bot.stats?.pages ?? 0,
      chunks: bot.stats?.chunks ?? 0,
    },
    contentVersion: bot.contentVersion ?? 0,
    createdAt: bot.createdAt,
    updatedAt: bot.updatedAt,
  };
}

export interface PublicBotConfig {
  botId: string;
  name: string;
  welcome: string;
  suggested: string[];
  fallbackText: string;
  persona: { name: string; avatarUrl: string };
  badgeVisible: boolean;
  aiEnabled: boolean;
  contactFormEnabled: boolean;
  replyPromise: string;
  language: string;
  theme: {
    accent: string;
    mode: string;
    position: string;
    offsetX: number;
    offsetY: number;
    launcher: string;
    launcherLabel: string;
    zIndex: number;
    hideOnMobile: boolean;
  };
}

export function publicBotConfig(bot: BotRecord): PublicBotConfig {
  const theme = bot.theme ?? {};
  return {
    botId: bot._id.toHexString(),
    name: bot.name,
    welcome: bot.welcome ?? '',
    // Written for the AI, and with it off there is no screen to edit them on.
    suggested: bot.aiEnabled === true ? (bot.suggested ?? []) : [],
    fallbackText: bot.fallbackText ?? '',
    persona: { name: bot.persona?.name ?? '', avatarUrl: bot.persona?.avatarUrl ?? '' },
    badgeVisible: bot.badgeVisible !== false,
    aiEnabled: bot.aiEnabled === true,
    contactFormEnabled: bot.handoff?.contactFormEnabled !== false,
    replyPromise: bot.handoff?.replyPromise ?? 'one business day',
    language: bot.language ?? 'auto',
    theme: {
      accent: theme.accent ?? '#4f46e5',
      mode: theme.mode ?? 'auto',
      position: theme.position ?? 'bottom-right',
      offsetX: theme.offsetX ?? 20,
      offsetY: theme.offsetY ?? 20,
      launcher: theme.launcher ?? 'circle',
      launcherLabel: theme.launcherLabel ?? '',
      zIndex: theme.zIndex ?? 2_147_483_000,
      hideOnMobile: theme.hideOnMobile === true,
    },
  };
}
