/**
 * Anthropic Messages API.
 *
 * docs/07-llm-gateway.md § Adapters: "Messages API, streaming, system prompt field,
 * max_tokens required."
 *
 * Two shape differences from OpenAI that the adapter absorbs:
 *   - the system prompt is a top-level field, not a message with role "system";
 *   - `max_tokens` is mandatory, so a default is supplied from the model table.
 */
import { ProviderError } from '../errors';
import { parseSse, postJson } from '../http';
import { estimateCostCents, findModel } from '../models';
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

const DEFAULT_BASE_URL = 'https://api.anthropic.com/v1';
const API_VERSION = '2023-06-01';
const DEFAULT_MAX_TOKENS = 4_096;

function baseUrl(config: AdapterConfig): string {
  return (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
}

function headers(config: AdapterConfig): Record<string, string> {
  return { 'x-api-key': config.key.reveal(), 'anthropic-version': API_VERSION };
}

function mapStopReason(reason: string | null | undefined): FinishReason | undefined {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
    case 'tool_use':
      return 'stop';
    case 'max_tokens':
      return 'length';
    case 'refusal':
      return 'content_filter';
    default:
      return undefined;
  }
}

export const anthropicAdapter: ProviderAdapter = {
  id: 'anthropic',

  async *chat(request: ChatRequest, config: AdapterConfig): AsyncIterable<Delta> {
    // System messages are hoisted out of the array and concatenated.
    const system = request.messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n');
    const messages = request.messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({ role: message.role, content: message.content }));

    const maxTokens =
      request.maxTokens ?? findModel(request.model)?.maxOutputTokens ?? DEFAULT_MAX_TOKENS;

    const response = await postJson({
      provider: 'anthropic',
      url: `${baseUrl(config)}/messages`,
      headers: headers(config),
      body: {
        model: request.model,
        messages,
        ...(system === '' ? {} : { system }),
        max_tokens: Math.min(maxTokens, findModel(request.model)?.maxOutputTokens ?? maxTokens),
        temperature: request.temperature ?? 0.3,
        stream: true,
      },
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }),
    });

    if (!response.body) {
      throw new ProviderError({
        code: 'provider_unavailable',
        provider: 'anthropic',
        message: 'Empty response body',
      });
    }

    // Input tokens arrive on message_start, output tokens on message_delta — they must be
    // carried across events and emitted together at the end.
    let tokensIn = 0;
    let tokensOut = 0;
    let finishReason: FinishReason | undefined;

    for await (const event of parseSse(response.body)) {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        continue;
      }

      const type = (payload['type'] as string | undefined) ?? event.event;

      if (type === 'message_start') {
        const usage = (payload['message'] as { usage?: { input_tokens?: number } } | undefined)
          ?.usage;
        tokensIn = usage?.input_tokens ?? 0;
        continue;
      }

      if (type === 'content_block_delta') {
        const delta = payload['delta'] as { type?: string; text?: string } | undefined;
        if (delta?.type === 'text_delta' && delta.text) yield { text: delta.text };
        continue;
      }

      if (type === 'message_delta') {
        const usage = payload['usage'] as { output_tokens?: number } | undefined;
        if (usage?.output_tokens !== undefined) tokensOut = usage.output_tokens;
        const delta = payload['delta'] as { stop_reason?: string } | undefined;
        finishReason = mapStopReason(delta?.stop_reason) ?? finishReason;
        continue;
      }

      if (type === 'error') {
        const error = payload['error'] as { message?: string } | undefined;
        throw new ProviderError({
          code: 'provider_unavailable',
          provider: 'anthropic',
          message: error?.message ?? 'Anthropic reported an error mid-stream',
          detail: event.data,
        });
      }

      if (type === 'message_stop') break;
    }

    yield { usage: { tokensIn, tokensOut }, finishReason: finishReason ?? 'stop' };
  },

  embed(_request: EmbedRequest, _config: AdapterConfig): Promise<EmbedResult> {
    // Anthropic has no embeddings endpoint. docs/02 § Scope by version fixes embeddings to
    // OpenAI or an OpenAI-compatible /embeddings, so a bot on Anthropic still needs an
    // OpenAI-compatible embedding key — the builder asks for one separately.
    return Promise.reject(
      new ProviderError({
        code: 'bad_request',
        provider: 'anthropic',
        message:
          'Anthropic does not provide embeddings. Add an OpenAI or OpenAI-compatible key for embeddings (docs/02 § Scope by version).',
      }),
    );
  },

  async verify(config: AdapterConfig): Promise<VerifyResult> {
    // No cheap models endpoint that works on every key tier, so verification is a one-token
    // completion — docs/07 § Key vault explicitly allows either.
    try {
      const response = await postJson({
        provider: 'anthropic',
        url: `${baseUrl(config)}/messages`,
        headers: headers(config),
        body: {
          model: 'claude-3-5-haiku-latest',
          max_tokens: 1,
          messages: [{ role: 'user', content: 'hi' }],
        },
        ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }),
      });
      await response.text();
      return { ok: true, models: [] };
    } catch (error) {
      if (error instanceof ProviderError) return { ok: false, models: [], error: error.message };
      throw error;
    }
  },

  estimateCostCents,
};
