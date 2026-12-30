/**
 * The two wire shapes of a bot.
 *
 * `serializeBot` is the dashboard's: every field the Embed, Replies and Settings
 * tabs edit. It is only ever reached through a permissioned route.
 *
 * `publicBotConfig` is the widget's, and the split is a security boundary, not a
 * convenience. Everything in it is served to any visitor on an allowed origin, so it
 * carries presentation and nothing else — no email list, no origin allow-list (a visitor who can read the response is already on an allowed
 * origin, and echoing the list would hand an attacker the exact string to spoof).
 */
import type { BotDocument } from '@chatninja/db/models';
import type { UploadPolicy } from '@chatninja/shared';
import type { Types } from 'mongoose';

import { uploadPolicy } from '@/lib/chat/attachments';

export type BotRecord = BotDocument & { _id: Types.ObjectId };

export interface SerializedBot {
  id: string;
  name: string;
  slug: string;
  status: string;
  persona: { name: string; avatarUrl: string };
  welcome: string;
  language: string;
  badgeVisible: boolean;
  theme: Record<string, unknown>;
  allowedOrigins: string[];
  handoff: {
    slackEnabled: boolean;
    emails: string[];
    contactFormEnabled: boolean;
    replyPromise: string;
    unanswered: { enabled: boolean; afterMinutes: number };
  };
  rateLimit: { perVisitorPer10m: number };
  createdAt: Date;
  updatedAt: Date;
}

export function serializeBot(bot: BotRecord): SerializedBot {
  return {
    id: bot._id.toHexString(),
    name: bot.name,
    slug: bot.slug,
    status: bot.status,
    persona: {
      name: bot.persona?.name ?? '',
      avatarUrl: bot.persona?.avatarUrl ?? '',
    },
    welcome: bot.welcome ?? '',
    language: bot.language ?? 'auto',
    badgeVisible: bot.badgeVisible !== false,
    theme: { ...(bot.theme ?? {}) },
    allowedOrigins: bot.allowedOrigins ?? [],
    handoff: {
      slackEnabled: bot.handoff?.slackEnabled === true,
      emails: bot.handoff?.emails ?? [],
      contactFormEnabled: bot.handoff?.contactFormEnabled !== false,
      replyPromise: bot.handoff?.replyPromise ?? 'one business day',
      unanswered: {
        enabled: bot.handoff?.unanswered?.enabled !== false,
        afterMinutes: bot.handoff?.unanswered?.afterMinutes ?? 5,
      },
    },
    rateLimit: { perVisitorPer10m: bot.rateLimit?.perVisitorPer10m ?? 20 },
    createdAt: bot.createdAt,
    updatedAt: bot.updatedAt,
  };
}

export interface PublicBotConfig {
  botId: string;
  name: string;
  welcome: string;
  persona: { name: string; avatarUrl: string };
  badgeVisible: boolean;
  contactFormEnabled: boolean;
  replyPromise: string;
  language: string;
  /** Null when this deployment has no file storage. */
  uploads: UploadPolicy | null;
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
    persona: { name: bot.persona?.name ?? '', avatarUrl: bot.persona?.avatarUrl ?? '' },
    badgeVisible: bot.badgeVisible !== false,
    contactFormEnabled: bot.handoff?.contactFormEnabled !== false,
    replyPromise: bot.handoff?.replyPromise ?? 'one business day',
    language: bot.language ?? 'auto',
    uploads: uploadPolicy(),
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
