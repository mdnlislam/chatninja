/**
 * The adapter contract every provider implements.
 *
 * docs/07-llm-gateway.md § Adapters is authoritative:
 *   chat({messages, model, temperature, maxTokens, stream}) → AsyncIterable<Delta>
 *   embed(texts[]) → number[][]
 *   verify() → {ok, models[]}
 *   estimateCost(tokensIn, tokensOut, model)
 *
 * A key arrives as a `Secret`, never a string, so an adapter cannot log it by accident.
 * `.reveal()` happens once, at the request boundary.
 */
import type { Secret } from '@chatninja/core/vault';

export type ProviderId = 'openai' | 'anthropic' | 'gemini' | 'openai_compatible';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  messages: ChatMessage[];
  model: string;
  temperature?: number;
  maxTokens?: number;
  /** Aborts the upstream request — used when an agent interrupts an AI reply (docs/12). */
  signal?: AbortSignal;
}

export interface TokenUsage {
  tokensIn: number;
  tokensOut: number;
}

/** One streamed chunk. `usage` and `finishReason` arrive on the final delta. */
export interface Delta {
  text?: string;
  usage?: TokenUsage;
  finishReason?: FinishReason;
}

export type FinishReason = 'stop' | 'length' | 'content_filter' | 'error';

export interface VerifyResult {
  ok: boolean;
  /** Empty when the provider cannot enumerate models; the curated table is used instead. */
  models: string[];
  error?: string;
}

export interface EmbedRequest {
  texts: string[];
  model: string;
  signal?: AbortSignal;
}

export interface EmbedResult {
  vectors: number[][];
  dimensions: number;
  usage: TokenUsage;
}

export interface AdapterConfig {
  key: Secret;
  /** Required for `openai_compatible`; defaults to the provider's own endpoint otherwise. */
  baseUrl?: string;
  /** docs/06 § Failure handling: 30 s. */
  timeoutMs?: number;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  chat(request: ChatRequest, config: AdapterConfig): AsyncIterable<Delta>;
  embed(request: EmbedRequest, config: AdapterConfig): Promise<EmbedResult>;
  verify(config: AdapterConfig): Promise<VerifyResult>;
  estimateCostCents(tokensIn: number, tokensOut: number, model: string): number | null;
}
