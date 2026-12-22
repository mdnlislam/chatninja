/**
 * Google Generative Language API.
 *
 * docs/07-llm-gateway.md § Adapters: "Generative Language API, streaming, safety settings
 * default."
 *
 * Three shape differences absorbed here:
 *   - the key goes in the query string, not a header;
 *   - messages are `contents` with `parts`, and the assistant role is called `model`;
 *   - streaming uses `:streamGenerateContent?alt=sse`.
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

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

function baseUrl(config: AdapterConfig): string {
  return (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
}

function mapFinishReason(reason: string | undefined): FinishReason | undefined {
  switch (reason) {
    case 'STOP':
      return 'stop';
    case 'MAX_TOKENS':
      return 'length';
    case 'SAFETY':
    case 'RECITATION':
    case 'BLOCKLIST':
      return 'content_filter';
    default:
      return undefined;
  }
}

interface GenerateChunk {
  candidates?: {
    content?: { parts?: { text?: string }[] };
    finishReason?: string;
  }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
}

export const geminiAdapter: ProviderAdapter = {
  id: 'gemini',

  async *chat(request: ChatRequest, config: AdapterConfig): AsyncIterable<Delta> {
    const systemText = request.messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n');

    const contents = request.messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: message.content }],
      }));

    const url = `${baseUrl(config)}/models/${request.model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(config.key.reveal())}`;

    const response = await postJson({
      provider: 'gemini',
      url,
      headers: {},
      body: {
        contents,
        ...(systemText === '' ? {} : { systemInstruction: { parts: [{ text: systemText }] } }),
        generationConfig: {
          temperature: request.temperature ?? 0.3,
          ...(request.maxTokens === undefined ? {} : { maxOutputTokens: request.maxTokens }),
        },
      },
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }),
    });

    if (!response.body) {
      throw new ProviderError({
        code: 'provider_unavailable',
        provider: 'gemini',
        message: 'Empty response body',
      });
    }

    let tokensIn = 0;
    let tokensOut = 0;
    let finishReason: FinishReason | undefined;

    for await (const event of parseSse(response.body)) {
      let chunk: GenerateChunk;
      try {
        chunk = JSON.parse(event.data) as GenerateChunk;
      } catch {
        continue;
      }

      const candidate = chunk.candidates?.[0];
      const text = candidate?.content?.parts?.map((part) => part.text ?? '').join('') ?? '';
      if (text) yield { text };

      finishReason = mapFinishReason(candidate?.finishReason) ?? finishReason;

      // Usage is cumulative across chunks, so the last value wins rather than a sum.
      if (chunk.usageMetadata) {
        tokensIn = chunk.usageMetadata.promptTokenCount ?? tokensIn;
        tokensOut = chunk.usageMetadata.candidatesTokenCount ?? tokensOut;
      }
    }

    yield { usage: { tokensIn, tokensOut }, finishReason: finishReason ?? 'stop' };
  },

  async embed(request: EmbedRequest, config: AdapterConfig): Promise<EmbedResult> {
    const url = `${baseUrl(config)}/models/${request.model}:batchEmbedContents?key=${encodeURIComponent(config.key.reveal())}`;

    const response = await postJson({
      provider: 'gemini',
      url,
      headers: {},
      body: {
        requests: request.texts.map((text) => ({
          model: `models/${request.model}`,
          content: { parts: [{ text }] },
        })),
      },
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }),
    });

    const payload = (await response.json()) as { embeddings?: { values: number[] }[] };
    const vectors = (payload.embeddings ?? []).map((embedding) => embedding.values);

    return {
      vectors,
      dimensions: vectors[0]?.length ?? 0,
      // The batch embed endpoint reports no token usage.
      usage: { tokensIn: 0, tokensOut: 0 },
    };
  },

  async verify(config: AdapterConfig): Promise<VerifyResult> {
    try {
      const payload = await getJson<{
        models?: { name: string; supportedGenerationMethods?: string[] }[];
      }>({
        provider: 'gemini',
        url: `${baseUrl(config)}/models?key=${encodeURIComponent(config.key.reveal())}`,
        headers: {},
        ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }),
      });

      const models = (payload.models ?? [])
        // `models/gemini-2.0-flash` → `gemini-2.0-flash`, matching what a bot stores.
        .map((model) => model.name.replace(/^models\//, ''))
        .sort();
      return { ok: true, models };
    } catch (error) {
      if (error instanceof ProviderError) return { ok: false, models: [], error: error.message };
      throw error;
    }
  },

  estimateCostCents,
};
