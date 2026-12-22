/**
 * A mock provider server that speaks all three wire formats.
 *
 * docs/18-testing-qa.md § Layers 2 requires each adapter to pass a contract suite against
 * recorded fixtures plus a mock server. A mock is used rather than only static fixtures
 * because the behaviour that actually breaks in production is streaming: chunk boundaries
 * that split a JSON frame, a stream that ends without usage, an error arriving mid-stream.
 * None of those can be exercised by replaying a single recorded body.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockBehaviour {
  /** Text the model "generates", emitted one token per chunk. */
  tokens?: string[];
  status?: number;
  errorBody?: string;
  tokensIn?: number;
  tokensOut?: number;
  /** Omit usage entirely, as several OpenAI-compatible endpoints do. */
  omitUsage?: boolean;
  /** Split each SSE frame across two TCP writes, mid-JSON. */
  splitFrames?: boolean;
  /** Emit a provider error partway through a successful stream. */
  errorMidStream?: boolean;
  finishReason?: string;
  delayMs?: number;
  models?: string[];
}

export interface MockProvider {
  url: string;
  close: () => Promise<void>;
  /** Every authorization / x-api-key / key= value the server has seen. */
  seenCredentials: string[];
  requests: { path: string; body: unknown }[];
  set: (behaviour: MockBehaviour) => void;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function startMockProvider(initial: MockBehaviour = {}): Promise<MockProvider> {
  let behaviour: MockBehaviour = {
    tokens: ['Hello', ' world'],
    tokensIn: 11,
    tokensOut: 2,
    ...initial,
  };
  const seenCredentials: string[] = [];
  const requests: { path: string; body: unknown }[] = [];

  const server: Server = createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const raw = Buffer.concat(chunks).toString('utf8');
      const url = new URL(req.url ?? '/', 'http://localhost');

      // Record every place a credential could arrive, so the leak test can assert on it.
      const auth =
        req.headers['authorization'] ?? req.headers['x-api-key'] ?? req.headers['api-key'];
      if (typeof auth === 'string') seenCredentials.push(auth);
      const queryKey = url.searchParams.get('key');
      if (queryKey) seenCredentials.push(queryKey);

      requests.push({ path: url.pathname, body: raw ? JSON.parse(raw) : null });

      if (behaviour.delayMs) await sleep(behaviour.delayMs);

      if (behaviour.status && behaviour.status >= 400) {
        res.writeHead(behaviour.status, { 'content-type': 'application/json' });
        res.end(behaviour.errorBody ?? JSON.stringify({ error: { message: 'mock failure' } }));
        return;
      }

      // ── model listing (verify) ────────────────────────────────────────────
      if (req.method === 'GET' && url.pathname.endsWith('/models')) {
        const models = behaviour.models ?? ['gpt-4o-mini', 'gpt-4o'];
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          url.pathname.includes('v1beta')
            ? JSON.stringify({ models: models.map((id) => ({ name: `models/${id}` })) })
            : JSON.stringify({ data: models.map((id) => ({ id })) }),
        );
        return;
      }

      // ── embeddings ────────────────────────────────────────────────────────
      if (url.pathname.endsWith('/embeddings')) {
        const input = (requests.at(-1)?.body as { input?: string[] })?.input ?? [''];
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            // Returned out of order on purpose: the adapter must sort by index.
            data: input
              .map((_text, index) => ({ index, embedding: [index + 0.1, 0.2, 0.3] }))
              .reverse(),
            usage: { prompt_tokens: 7 },
          }),
        );
        return;
      }

      if (url.pathname.includes(':batchEmbedContents')) {
        const body = requests.at(-1)?.body as { requests?: unknown[] };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            embeddings: (body.requests ?? []).map((_r, index) => ({
              values: [index + 0.1, 0.2, 0.3],
            })),
          }),
        );
        return;
      }

      // ── streaming chat ────────────────────────────────────────────────────
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });

      const write = (payload: string) => {
        const frame = `data: ${payload}\n\n`;
        if (behaviour.splitFrames) {
          // Split mid-JSON: a parser that assumes one chunk is one event drops tokens here.
          const middle = Math.floor(frame.length / 2);
          res.write(frame.slice(0, middle));
          res.write(frame.slice(middle));
        } else {
          res.write(frame);
        }
      };

      const isAnthropic = url.pathname.endsWith('/messages');
      const isGemini = url.pathname.includes(':streamGenerateContent');
      const tokens = behaviour.tokens ?? [];

      if (isAnthropic) {
        write(
          JSON.stringify({
            type: 'message_start',
            message: { usage: { input_tokens: behaviour.tokensIn ?? 0 } },
          }),
        );
        for (const token of tokens) {
          write(
            JSON.stringify({
              type: 'content_block_delta',
              delta: { type: 'text_delta', text: token },
            }),
          );
          if (behaviour.errorMidStream) {
            write(JSON.stringify({ type: 'error', error: { message: 'overloaded' } }));
            res.end();
            return;
          }
        }
        write(
          JSON.stringify({
            type: 'message_delta',
            delta: { stop_reason: behaviour.finishReason ?? 'end_turn' },
            usage: { output_tokens: behaviour.tokensOut ?? tokens.length },
          }),
        );
        write(JSON.stringify({ type: 'message_stop' }));
        res.end();
        return;
      }

      if (isGemini) {
        for (const [index, token] of tokens.entries()) {
          write(
            JSON.stringify({
              candidates: [
                {
                  content: { parts: [{ text: token }] },
                  ...(index === tokens.length - 1
                    ? { finishReason: behaviour.finishReason ?? 'STOP' }
                    : {}),
                },
              ],
              ...(behaviour.omitUsage
                ? {}
                : {
                    usageMetadata: {
                      promptTokenCount: behaviour.tokensIn ?? 0,
                      candidatesTokenCount: behaviour.tokensOut ?? tokens.length,
                    },
                  }),
            }),
          );
        }
        res.end();
        return;
      }

      // OpenAI-compatible
      for (const token of tokens) {
        write(JSON.stringify({ choices: [{ delta: { content: token }, finish_reason: null }] }));
      }
      write(
        JSON.stringify({
          choices: [{ delta: {}, finish_reason: behaviour.finishReason ?? 'stop' }],
          ...(behaviour.omitUsage
            ? {}
            : {
                usage: {
                  prompt_tokens: behaviour.tokensIn ?? 0,
                  completion_tokens: behaviour.tokensOut ?? tokens.length,
                },
              }),
        }),
      );
      write('[DONE]');
      res.end();
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    seenCredentials,
    requests,
    set: (next: MockBehaviour) => {
      behaviour = { tokens: ['Hello', ' world'], tokensIn: 11, tokensOut: 2, ...next };
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
