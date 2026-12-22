/**
 * The wire shapes the dashboard reads, mirroring lib/bots/serialize.ts and
 * lib/bots/conversations.ts.
 *
 * Restated as interfaces rather than imported from the serializers: those pull in Mongoose
 * document types, and a client component that imports them drags the database into the
 * browser bundle. The API responses are JSON, so dates arrive as strings.
 */
export interface BotSummary {
  id: string;
  name: string;
  slug: string;
  status: 'draft' | 'published' | 'archived';
  chatKeyId: string | null;
  embeddingKeyId: string | null;
  provider: string;
  model: string;
  embeddingModel: string;
  temperature: number;
  template: string;
  systemPrompt: string;
  persona: { name: string; avatarUrl: string };
  strictness: 'strict' | 'balanced' | 'permissive';
  fallbackText: string;
  guardrails: { blockedTopics: string[]; noCompetitors: boolean; noLegalMedical: boolean };
  aiEnabled: boolean;
  welcome: string;
  suggested: string[];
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
  sourceCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface SourceSummary {
  id: string;
  type: 'website' | 'url' | 'file' | 'text' | 'qna';
  title: string | null;
  status: 'queued' | 'crawling' | 'parsing' | 'embedding' | 'ready' | 'error' | 'paused';
  error: string | null;
  pages: number;
  pagesTotal: number;
  characters: number;
  chunks: number;
  lastSyncedAt: string | null;
  config: Record<string, unknown> | null;
  createdAt: string;
}

export interface FairUseReport {
  status: 'ok' | 'warning' | 'exceeded';
  message?: string;
  pages?: { used: number; limit: number; ratio: number };
  characters?: { used: number; limit: number; ratio: number };
}

export interface ProviderKeySummary {
  id: string;
  provider: string;
  kind: 'chat' | 'embedding' | 'crawler';
  label: string;
  baseUrl: string | null;
  last4: string;
  status: 'ok' | 'invalid' | 'rate_limited' | 'unverified';
  lastVerifiedAt: string | null;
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
  trial: { used: number; cap: number };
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
  feedback: number;
  createdAt: string;
}

export interface ConversationDetail {
  id: string;
  channel: string;
  state: 'open' | 'handoff' | 'closed';
  /** A person, not the AI, answers this conversation. */
  human: boolean;
  unread: number;
  contact: { name: string | null; email: string | null };
  pageUrl: string | null;
  createdAt: string;
}

export interface TranscriptMessage {
  id: string;
  seq: number;
  from: 'visitor' | 'ai' | 'agent' | 'system';
  content: string;
  citations: { title: string | null; url: string | null; snippet: string; score: number }[];
  feedback: 'up' | 'down' | null;
  model: string | null;
  cacheHit: boolean;
  latencyMs: number | null;
  createdAt: string;
}

export interface LeadSummary {
  id: string;
  source: string;
  conversationId: string | null;
  fields: Record<string, string>;
  createdAt: string;
}
