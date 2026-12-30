/**
 * The wire shapes the dashboard reads, mirroring lib/bots/serialize.ts and
 * lib/bots/conversations.ts.
 *
 * Restated as interfaces rather than imported from the serializers: those pull in Mongoose
 * document types, and a client component that imports them drags the database into the
 * browser bundle. The API responses are JSON, so dates arrive as strings.
 */
import type { AttachmentInfo, UploadPolicy } from '@chatninja/shared/attachments';

export interface BotSummary {
  id: string;
  name: string;
  slug: string;
  status: 'draft' | 'published' | 'archived';
  persona: { name: string; avatarUrl: string };
  welcome: string;
  language: string;
  badgeVisible: boolean;
  theme: {
    accent: string;
    mode: 'auto' | 'light' | 'dark';
    position: 'bottom-right' | 'bottom-left';
    offsetX: number;
    offsetY: number;
    launcher: 'circle' | 'pill';
    launcherLabel: string;
    zIndex: number;
    hideOnMobile: boolean;
  };
  allowedOrigins: string[];
  handoff: {
    slackEnabled: boolean;
    emails: string[];
    contactFormEnabled: boolean;
    replyPromise: string;
    unanswered: { enabled: boolean; afterMinutes: number };
  };
  rateLimit: { perVisitorPer10m: number };
  createdAt: string;
  updatedAt: string;
}

export interface MemberSummary {
  id: string;
  userId: string;
  email: string | null;
  name: string | null;
  role: 'owner' | 'admin' | 'agent' | 'client_viewer';
  acceptedAt: string | null;
}

export interface AccountSummary {
  id: string;
  name: string;
  slug: string;
  tier: string;
  features: Record<string, boolean>;
  limits: { bots: number; charsPerBot: number; pagesPerBot: number; concurrentVisitors: number };
  retentionDays: number | null;
  identityConfigured: boolean;
  identitySetAt: string | null;
}

export interface ConversationSummary {
  id: string;
  channel: string;
  state: 'open' | 'handoff' | 'closed';
  visitorSid: string;
  pageUrl: string | null;
  messageCount: number;
  lastText: string | null;
  lastMessageAt: string | null;
  unread: number;
  createdAt: string;
}

export interface ConversationDetail {
  id: string;
  channel: string;
  state: 'open' | 'handoff' | 'closed';
  unread: number;
  contact: { name: string | null; email: string | null };
  pageUrl: string | null;
  createdAt: string;
  /** Null when this deployment has no file storage. */
  uploads: UploadPolicy | null;
}

export interface TranscriptMessage {
  id: string;
  seq: number;
  from: 'visitor' | 'ai' | 'agent' | 'system';
  content: string;
  attachments: AttachmentInfo[];
  createdAt: string;
}

export interface LeadSummary {
  id: string;
  source: string;
  conversationId: string | null;
  fields: Record<string, string>;
  createdAt: string;
}
