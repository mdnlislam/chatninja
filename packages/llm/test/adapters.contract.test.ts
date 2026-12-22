/**
 * ═══════════════════════════════════════════════════════════════════════════════
 *  G1 — the shared adapter contract suite (docs/07-llm-gateway.md § Acceptance)
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * "Each adapter passes the shared contract suite (stream, stop, error mapping, token
 * usage)." One suite, three adapters, parameterised — so a fourth provider added later
 * inherits every case, and an adapter cannot pass by having its own weaker tests.
 */
import { Secret } from '@chatninja/core/vault';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ProviderError } from '../src/errors';
import { anthropicAdapter } from '../src/providers/anthropic';
import { geminiAdapter } from '../src/providers/gemini';
import { openaiAdapter } from '../src/providers/openai';
import type { Delta, ProviderAdapter } from '../src/types';

import { startMockProvider, type MockProvider } from './mockProvider';

const KEY = 'sk-contract-test-0123456789abcdefghij';

let mock: MockProvider;

/** Each adapter's base URL differs in shape; the mock serves all three. */
const CASES: {
  name: string;
  adapter: ProviderAdapter;
  baseUrl: () => string;
  model: string;
  embeds: boolean;
}[] = [
  {
    name: 'openai',
    adapter: openaiAdapter,
    baseUrl: () => `${mock.url}/v1`,
    model: 'gpt-4o-mini',
    embeds: true,
  },
  {
    name: 'anthropic',
    adapter: anthropicAdapter,
    baseUrl: () => `${mock.url}/v1`,
    model: 'claude-3-5-haiku-latest',
    embeds: false,
  },
  {
    name: 'gemini',
    adapter: geminiAdapter,
    baseUrl: () => `${mock.url}/v1beta`,
    model: 'gemini-2.0-flash',
    embeds: true,
  },
];

async function collect(stream: AsyncIterable<Delta>): Promise<{ text: string; deltas: Delta[] }> {
  const deltas: Delta[] = [];
  let text = '';
  for await (const delta of stream) {
    deltas.push(delta);
    if (delta.text) text += delta.text;
  }
  return { text, deltas };
}

beforeAll(async () => {
  mock = await startMockProvider();
});

afterAll(async () => {
  await mock.close();
});

describe.each(CASES)('$name adapter', ({ adapter, baseUrl, model, embeds }) => {
  const config = () => ({ key: new Secret(KEY, 'test'), baseUrl: baseUrl() });

  it('streams text in order', async () => {
    mock.set({ tokens: ['Hello', ', ', 'world'] });
    const { text } = await collect(
      adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model }, config()),
    );
    expect(text).toBe('Hello, world');
  });

  it('reports token usage', async () => {
    mock.set({ tokens: ['a', 'b'], tokensIn: 42, tokensOut: 7 });
    const { deltas } = await collect(
      adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model }, config()),
    );

    const usage = deltas
      .map((delta) => delta.usage)
      .filter(Boolean)
      .at(-1);
    expect(usage).toEqual({ tokensIn: 42, tokensOut: 7 });
  });

  it('reports a finish reason', async () => {
    mock.set({ tokens: ['x'] });
    const { deltas } = await collect(
      adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model }, config()),
    );
    expect(
      deltas
        .map((d) => d.finishReason)
        .filter(Boolean)
        .at(-1),
    ).toBe('stop');
  });

  it('survives an SSE frame split mid-JSON across two writes', async () => {
    // The failure this guards against looks like a flaky provider: tokens go missing only
    // under load, when TCP happens to split a chunk inside a JSON body.
    mock.set({ tokens: ['one', 'two', 'three'], splitFrames: true });
    const { text } = await collect(
      adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model }, config()),
    );
    expect(text).toBe('onetwothree');
  });

  it('maps 401 to key_invalid', async () => {
    mock.set({ status: 401, errorBody: '{"error":{"message":"invalid api key"}}' });
    await expect(
      collect(adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model }, config())),
    ).rejects.toMatchObject({ code: 'key_invalid' });
  });

  it('maps 429 to rate_limited and marks it retryable', async () => {
    mock.set({ status: 429, errorBody: 'rate limit exceeded' });
    const error = await collect(
      adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model }, config()),
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).code).toBe('rate_limited');
    expect((error as ProviderError).retryable).toBe(true);
  }, 20_000);

  it('maps 500 to provider_unavailable', async () => {
    mock.set({ status: 500, errorBody: 'upstream exploded' });
    await expect(
      collect(adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model }, config())),
    ).rejects.toMatchObject({ code: 'provider_unavailable' });
  }, 20_000);

  it('maps a context-length complaint to context_length', async () => {
    mock.set({ status: 400, errorBody: '{"error":{"message":"maximum context length exceeded"}}' });
    await expect(
      collect(adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model }, config())),
    ).rejects.toMatchObject({ code: 'context_length' });
  });

  it('never puts the key in the error detail', async () => {
    mock.set({ status: 401, errorBody: `{"error":{"message":"invalid key ${KEY}"}}` });
    const error = (await collect(
      adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model }, config()),
    ).catch((caught: unknown) => caught)) as ProviderError;

    // The provider echoed the key back in its error body — exactly the S1 nightmare.
    expect(error.detail ?? '').not.toContain(KEY);
    expect(error.detail ?? '').toContain('[redacted]');
  });

  it('shows a visitor nothing specific about the failure', async () => {
    mock.set({ status: 401, errorBody: 'invalid key' });
    const error = (await collect(
      adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model }, config()),
    ).catch((caught: unknown) => caught)) as ProviderError;

    // docs/07 G3: the visitor sees exactly this, the detail is owner-only.
    expect(error.visitorMessage).toBe('This assistant is temporarily unavailable.');
  });

  it('honours an abort signal, so an agent can interrupt an AI reply', async () => {
    mock.set({ tokens: ['a'], delayMs: 2_000 });
    const controller = new AbortController();
    setTimeout(() => controller.abort(new Error('agent took over')), 50);

    await expect(
      collect(
        adapter.chat(
          { messages: [{ role: 'user', content: 'hi' }], model, signal: controller.signal },
          config(),
        ),
      ),
    ).rejects.toThrow();
  });

  it('verifies a working key', async () => {
    mock.set({ tokens: ['ok'], models: ['gpt-4o-mini', 'gpt-4o'] });
    const result = await adapter.verify(config());
    expect(result.ok).toBe(true);
  });

  it('reports an unusable key without throwing', async () => {
    mock.set({ status: 401, errorBody: 'nope' });
    const result = await adapter.verify(config());
    expect(result.ok).toBe(false);
    expect(result.models).toEqual([]);
  }, 20_000);

  it('sends the key in the provider-specific position', async () => {
    mock.set({ tokens: ['x'] });
    await collect(adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model }, config()));
    expect(mock.seenCredentials.some((value) => value.includes(KEY))).toBe(true);
  });

  if (embeds) {
    it('embeds a batch, preserving input order', async () => {
      mock.set({});
      const result = await adapter.embed(
        { texts: ['first', 'second', 'third'], model: 'text-embedding-3-small' },
        config(),
      );

      expect(result.vectors).toHaveLength(3);
      // The mock returns the batch reversed; the adapter must restore input order.
      expect(result.vectors[0]![0]).toBeCloseTo(0.1);
      expect(result.vectors[1]![0]).toBeCloseTo(1.1);
      expect(result.vectors[2]![0]).toBeCloseTo(2.1);
      // docs/05 § Embedding: the dimension is detected, not assumed.
      expect(result.dimensions).toBe(3);
    });
  } else {
    it('refuses to embed, pointing at the documented alternative', async () => {
      await expect(adapter.embed({ texts: ['x'], model: 'none' }, config())).rejects.toThrow(
        /does not provide embeddings/i,
      );
    });
  }
});

describe('provider-specific shapes', () => {
  it('anthropic hoists system messages into the top-level field', async () => {
    mock.set({ tokens: ['ok'] });
    await collect(
      anthropicAdapter.chat(
        {
          messages: [
            { role: 'system', content: 'You are terse.' },
            { role: 'user', content: 'hi' },
          ],
          model: 'claude-3-5-haiku-latest',
        },
        { key: new Secret(KEY, 'test'), baseUrl: `${mock.url}/v1` },
      ),
    );

    const body = mock.requests.at(-1)?.body as {
      system?: string;
      messages?: unknown[];
      max_tokens?: number;
    };
    expect(body.system).toBe('You are terse.');
    expect(body.messages).toHaveLength(1);
    // docs/07: max_tokens is required by the Messages API, so the adapter always supplies it.
    expect(body.max_tokens).toBeGreaterThan(0);
  });

  it('gemini renames the assistant role to model', async () => {
    mock.set({ tokens: ['ok'] });
    await collect(
      geminiAdapter.chat(
        {
          messages: [
            { role: 'user', content: 'hi' },
            { role: 'assistant', content: 'hello' },
            { role: 'user', content: 'again' },
          ],
          model: 'gemini-2.0-flash',
        },
        { key: new Secret(KEY, 'test'), baseUrl: `${mock.url}/v1beta` },
      ),
    );

    const body = mock.requests.at(-1)?.body as { contents?: { role: string }[] };
    expect(body.contents?.map((content) => content.role)).toEqual(['user', 'model', 'user']);
  });

  it('openai tolerates an endpoint that reports no usage', async () => {
    // Several OpenAI-compatible endpoints omit usage entirely; the stream must still finish.
    mock.set({ tokens: ['a', 'b'], omitUsage: true });
    const { text, deltas } = await collect(
      openaiAdapter.chat(
        { messages: [{ role: 'user', content: 'hi' }], model: 'gpt-4o-mini' },
        { key: new Secret(KEY, 'test'), baseUrl: `${mock.url}/v1` },
      ),
    );
    expect(text).toBe('ab');
    expect(deltas.some((delta) => delta.usage)).toBe(false);
  });

  it('anthropic surfaces an error that arrives mid-stream', async () => {
    mock.set({ tokens: ['partial'], errorMidStream: true });
    await expect(
      collect(
        anthropicAdapter.chat(
          { messages: [{ role: 'user', content: 'hi' }], model: 'claude-3-5-haiku-latest' },
          { key: new Secret(KEY, 'test'), baseUrl: `${mock.url}/v1` },
        ),
      ),
    ).rejects.toThrow(/overloaded/);
  });
});
