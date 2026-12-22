/**
 * Model catalogue: context windows and prices.
 *
 * docs/07-llm-gateway.md § Cost estimation requires a per-model input/output price so
 * `usageEvents.estCostCents` can be computed on every call, and § Adapters says to fall back
 * to a curated list when a provider's API cannot enumerate models.
 *
 * Prices are USD per 1M tokens and go stale — `PRICES_AS_OF` is rendered in the usage
 * dashboard (docs/13) so nobody mistakes an estimate for a bill. An unknown model yields a
 * null cost that is flagged rather than a silently wrong number.
 */
export const PRICES_AS_OF = '2026-09-01';

export interface ModelSpec {
  id: string;
  provider: 'openai' | 'anthropic' | 'gemini' | 'openai_compatible';
  /** Total context window in tokens. */
  contextWindow: number;
  maxOutputTokens: number;
  /** USD per 1M tokens. */
  inputPricePerMillion: number;
  outputPricePerMillion: number;
  /** Cheap, fast models suitable for the summarisation and classification side-calls. */
  mini?: boolean;
  embedding?: boolean;
  dimensions?: number;
}

export const MODELS: ModelSpec[] = [
  // ─── OpenAI ────────────────────────────────────────────────────────────────
  {
    id: 'gpt-4o-mini',
    provider: 'openai',
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
    inputPricePerMillion: 0.15,
    outputPricePerMillion: 0.6,
    mini: true,
  },
  {
    id: 'gpt-4o',
    provider: 'openai',
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
    inputPricePerMillion: 2.5,
    outputPricePerMillion: 10,
  },
  {
    id: 'gpt-4.1-mini',
    provider: 'openai',
    contextWindow: 1_047_576,
    maxOutputTokens: 32_768,
    inputPricePerMillion: 0.4,
    outputPricePerMillion: 1.6,
    mini: true,
  },
  {
    id: 'gpt-4.1',
    provider: 'openai',
    contextWindow: 1_047_576,
    maxOutputTokens: 32_768,
    inputPricePerMillion: 2,
    outputPricePerMillion: 8,
  },
  {
    id: 'text-embedding-3-small',
    provider: 'openai',
    contextWindow: 8_191,
    maxOutputTokens: 0,
    inputPricePerMillion: 0.02,
    outputPricePerMillion: 0,
    embedding: true,
    dimensions: 1536,
  },
  {
    id: 'text-embedding-3-large',
    provider: 'openai',
    contextWindow: 8_191,
    maxOutputTokens: 0,
    inputPricePerMillion: 0.13,
    outputPricePerMillion: 0,
    embedding: true,
    dimensions: 3072,
  },

  // ─── Anthropic ─────────────────────────────────────────────────────────────
  {
    id: 'claude-3-5-haiku-latest',
    provider: 'anthropic',
    contextWindow: 200_000,
    maxOutputTokens: 8_192,
    inputPricePerMillion: 0.8,
    outputPricePerMillion: 4,
    mini: true,
  },
  {
    id: 'claude-sonnet-4-5',
    provider: 'anthropic',
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    inputPricePerMillion: 3,
    outputPricePerMillion: 15,
  },
  {
    id: 'claude-opus-4-5',
    provider: 'anthropic',
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    inputPricePerMillion: 5,
    outputPricePerMillion: 25,
  },

  // ─── Google ────────────────────────────────────────────────────────────────
  {
    id: 'gemini-2.0-flash',
    provider: 'gemini',
    contextWindow: 1_048_576,
    maxOutputTokens: 8_192,
    inputPricePerMillion: 0.1,
    outputPricePerMillion: 0.4,
    mini: true,
  },
  {
    id: 'gemini-2.5-flash',
    provider: 'gemini',
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    inputPricePerMillion: 0.3,
    outputPricePerMillion: 2.5,
    mini: true,
  },
  {
    id: 'gemini-2.5-pro',
    provider: 'gemini',
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    inputPricePerMillion: 1.25,
    outputPricePerMillion: 10,
  },
  {
    id: 'text-embedding-004',
    provider: 'gemini',
    contextWindow: 2_048,
    maxOutputTokens: 0,
    inputPricePerMillion: 0,
    outputPricePerMillion: 0,
    embedding: true,
    dimensions: 768,
  },
];

const BY_ID = new Map(MODELS.map((model) => [model.id, model]));

export function findModel(id: string): ModelSpec | undefined {
  return BY_ID.get(id);
}

/** docs/06 § Context budgeting: "window per model from a table, fallback 16k". */
export const FALLBACK_CONTEXT_WINDOW = 16_000;

export function contextWindowFor(modelId: string): number {
  return findModel(modelId)?.contextWindow ?? FALLBACK_CONTEXT_WINDOW;
}

/**
 * Estimated cost in integer cents (CLAUDE.md: money in integer cents).
 * Returns null for an unknown model so the caller can flag it rather than record a zero.
 */
export function estimateCostCents(
  tokensIn: number,
  tokensOut: number,
  modelId: string,
): number | null {
  const spec = findModel(modelId);
  if (!spec) return null;
  const dollars =
    (tokensIn / 1_000_000) * spec.inputPricePerMillion +
    (tokensOut / 1_000_000) * spec.outputPricePerMillion;
  // Rounded to the nearest cent; a sub-cent call costs 0, which is the honest answer.
  return Math.round(dollars * 100);
}

/** docs/07 § Recommended defaults per template. */
export const TEMPLATE_DEFAULTS: Record<
  string,
  { openai: string; anthropic: string; gemini: string }
> = {
  support: {
    openai: 'gpt-4o-mini',
    anthropic: 'claude-3-5-haiku-latest',
    gemini: 'gemini-2.0-flash',
  },
  docs: { openai: 'gpt-4o-mini', anthropic: 'claude-3-5-haiku-latest', gemini: 'gemini-2.0-flash' },
  sales: { openai: 'gpt-4o', anthropic: 'claude-sonnet-4-5', gemini: 'gemini-2.5-pro' },
  ecommerce: {
    openai: 'gpt-4o-mini',
    anthropic: 'claude-3-5-haiku-latest',
    gemini: 'gemini-2.0-flash',
  },
  custom: {
    openai: 'gpt-4o-mini',
    anthropic: 'claude-3-5-haiku-latest',
    gemini: 'gemini-2.0-flash',
  },
};

/** The cheap model used for summaries, guardrail classification and handoff intent. */
export function miniModelFor(provider: ModelSpec['provider']): string {
  return MODELS.find((model) => model.provider === provider && model.mini)?.id ?? 'gpt-4o-mini';
}
