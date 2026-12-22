/** Adapter lookup by provider id. */
import { anthropicAdapter } from './providers/anthropic';
import { geminiAdapter } from './providers/gemini';
import { openaiAdapter, openaiCompatibleAdapter } from './providers/openai';
import type { ProviderAdapter, ProviderId } from './types';

export const ADAPTERS: Record<ProviderId, ProviderAdapter> = {
  openai: openaiAdapter,
  openai_compatible: openaiCompatibleAdapter,
  anthropic: anthropicAdapter,
  gemini: geminiAdapter,
};

export function adapterFor(provider: ProviderId): ProviderAdapter {
  const adapter = ADAPTERS[provider];
  if (!adapter) throw new Error(`No adapter for provider "${provider}"`);
  return adapter;
}
