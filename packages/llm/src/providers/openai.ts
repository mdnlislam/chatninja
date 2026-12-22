/**
 * OpenAI and every OpenAI-compatible endpoint.
 *
 * docs/07-llm-gateway.md § Adapters: one adapter covers OpenAI, OpenRouter, Groq, DeepSeek,
 * Qwen/DashScope, Mistral, Together, Azure and Ollama/vLLM — they differ only in base URL
 * and, for Azure, the auth header. That is why `openai_compatible` is a base URL plus a key
 * rather than a growing list of bespoke adapters.
 */
import { ProviderError } from '../errors';
import { getJson, parseSse, postJson } from '../http';
import { estimateCostCents } from '../models';
import type {
  AdapterConfig,
  ChatRequest,
  Delta,
  EmbedRequest,
  EmbedResult,
  FinishReason,
  ProviderAdapter,
  VerifyResult,
} from '../types';

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

interface ChatChunk {
  choices?: { delta?: { content?: string }; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
}

function baseUrl(config: AdapterConfig): string {
  return (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
}

/**
 * Azure exposes the same API but authenticates with `api-key` instead of a bearer token.
 * Detecting it from the host keeps one adapter covering both rather than forking it.
 */
function authHeaders(config: AdapterConfig): Record<string, string> {
  const url = baseUrl(config);
  if (url.includes('.azure.com')) return { 'api-key': config.key.reveal() };
  return { authorization: `Bearer ${config.key.reveal()}` };
}

function mapFinishReason(reason: string | null | undefined): FinishReason | undefined {
  switch (reason) {
    case 'stop':
      return 'stop';
    case 'length':
      return 'length';
    case 'content_filter':
      return 'content_filter';
    case null:
    case undefined:
      return undefined;
    default:
      return 'stop';
  }
}

export const openaiAdapter: ProviderAdapter = {
  id: 'openai',

  async *chat(request: ChatRequest, config: AdapterConfig): AsyncIterable<Delta> {
    const response = await postJson({
      provider: 'openai',
      url: `${baseUrl(config)}/chat/completions`,
      headers: authHeaders(config),
      body: {
        model: request.model,
        messages: request.messages,
        temperature: request.temperature ?? 0.3,
        ...(request.maxTokens === undefined ? {} : { max_tokens: request.maxTokens }),
        stream: true,
        // Not every compatible endpoint honours this, so usage is also estimated downstream.
        stream_options: { include_usage: true },
      },
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }),
    });

    if (!response.body)
      throw new ProviderError({
        code: 'provider_unavailable',
        provider: 'openai',
        message: 'Empty response body',
      });

    for await (const event of parseSse(response.body)) {
      if (event.data === '[DONE]') return;

      let chunk: ChatChunk;
      try {
        chunk = JSON.parse(event.data) as ChatChunk;
      } catch {
        continue; // A keep-alive comment or a partial frame; never fatal.
      }

      const choice = chunk.choices?.[0];
      const delta: Delta = {};
      if (choice?.delta?.content) delta.text = choice.delta.content;

      const finish = mapFinishReason(choice?.finish_reason);
      if (finish) delta.finishReason = finish;

      if (chunk.usage) {
        delta.usage = {
          tokensIn: chunk.usage.prompt_tokens ?? 0,
          tokensOut: chunk.usage.completion_tokens ?? 0,
        };
      }

      if (
        delta.text !== undefined ||
        delta.usage !== undefined ||
        delta.finishReason !== undefined
      ) {
        yield delta;
      }
    }
  },

  async embed(request: EmbedRequest, config: AdapterConfig): Promise<EmbedResult> {
    const response = await postJson({
      provider: 'openai',
      url: `${baseUrl(config)}/embeddings`,
      headers: authHeaders(config),
      body: { model: request.model, input: request.texts },
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }),
    });

    const payload = (await response.json()) as {
      data: { embedding: number[]; index: number }[];
      usage?: { prompt_tokens?: number; total_tokens?: number };
    };

    // The API does not guarantee input order in the response.
    const vectors = [...payload.data].sort((a, b) => a.index - b.index).map((row) => row.embedding);

    return {
      vectors,
      // docs/05 § Embedding: dimension is detected from the first response, not assumed.
      dimensions: vectors[0]?.length ?? 0,
      usage: { tokensIn: payload.usage?.prompt_tokens ?? 0, tokensOut: 0 },
    };
  },

  async verify(config: AdapterConfig): Promise<VerifyResult> {
    try {
      const payload = await getJson<{ data?: { id: string }[] }>({
        provider: 'openai',
        url: `${baseUrl(config)}/models`,
        headers: authHeaders(config),
        ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }),
      });
      return { ok: true, models: (payload.data ?? []).map((model) => model.id).sort() };
    } catch (error) {
      if (error instanceof ProviderError) {
        return {
          ok: false,
          models: [],
          ...(error.detail === undefined ? {} : { error: error.message }),
        };
      }
      throw error;
    }
  },

  estimateCostCents,
};

/**
 * The same implementation under a different id. A compatible endpoint's model ids are not in
 * the curated price table, so cost estimation returns null and the usage row is flagged
 * rather than recording a confidently wrong number.
 */
export const openaiCompatibleAdapter: ProviderAdapter = {
  ...openaiAdapter,
  id: 'openai_compatible',
  estimateCostCents: (tokensIn, tokensOut, model) => estimateCostCents(tokensIn, tokensOut, model),
};
