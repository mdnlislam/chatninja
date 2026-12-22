/**
 * @chatninja/llm — BYOK provider gateway (docs/07-llm-gateway.md).
 *
 * Application code calls `gateway.chat` / `gateway.embed`, never an adapter directly: the
 * gateway is what enforces the trial cap, writes the usage row and marks a bad key invalid.
 */
export { ADAPTERS, adapterFor } from './registry';
export {
  chat,
  consumeTrialMessage,
  embed,
  resolveKey,
  trialMessagesUsed,
  TrialExhaustedError,
  verifyStoredKey,
  type ResolvedKey,
  type UsageContext,
} from './gateway';
export {
  isProviderError,
  mapHttpError,
  ProviderError,
  timeoutError,
  type ProviderErrorCode,
} from './errors';
export {
  contextWindowFor,
  estimateCostCents,
  FALLBACK_CONTEXT_WINDOW,
  findModel,
  miniModelFor,
  MODELS,
  PRICES_AS_OF,
  TEMPLATE_DEFAULTS,
  type ModelSpec,
} from './models';
export { anthropicAdapter } from './providers/anthropic';
export { geminiAdapter } from './providers/gemini';
export { openaiAdapter, openaiCompatibleAdapter } from './providers/openai';
export type {
  AdapterConfig,
  ChatMessage,
  ChatRequest,
  Delta,
  EmbedRequest,
  EmbedResult,
  FinishReason,
  ProviderAdapter,
  ProviderId,
  TokenUsage,
  VerifyResult,
} from './types';
