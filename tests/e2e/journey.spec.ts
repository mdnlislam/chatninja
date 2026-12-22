/**
 * The whole customer journey, in a real browser, against the real app and the real worker.
 *
 *   sign up (stand-in for purchase; there is no billing yet) -> connect an AI key ->
 *   teach the bot -> copy the embed snippet from the dashboard -> paste it on "our website" ->
 *   a visitor asks a question -> a grounded, cited answer streams back -> the owner sees it.
 *
 * Needs the worker running (E2E_JOURNEY=1). The AI provider is a local OpenAI-compatible
 * mock, so no real key is spent; everything else is the shipped code path.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';

import { expect, test, type APIRequestContext } from '@playwright/test';

test.skip(!process.env['E2E_JOURNEY'], 'needs E2E_JOURNEY=1 and the worker running');

const PORT = 4010;
const DIM = 1536;
const ANSWER = 'Refunds are available within 14 days of purchase [1].';

function vector(text: string): number[] {
  const vec = new Array<number>(DIM).fill(0);
  for (const term of text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)) {
    let h = 0;
    for (let i = 0; i < term.length; i += 1) h = (h * 31 + term.charCodeAt(i)) >>> 0;
    vec[h % DIM] = (vec[h % DIM] ?? 0) + 1;
  }
  const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0)) || 1;
  return vec.map((x) => x / norm);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c: Buffer) => (data += c.toString()));
    req.on('end', () => resolve(data));
  });
}

/** An OpenAI-compatible provider: /models, /embeddings, streamed /chat/completions. */
function startMockProvider(): Promise<Server> {
  const server = createServer((req, res) => {
    void (async () => {
      const path = (req.url ?? '').replace(/^\/v1/, '');
      if (req.method === 'GET' && path === '/models') {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({ data: [{ id: 'gpt-4o-mini' }, { id: 'text-embedding-3-small' }] }),
        );
        return;
      }
      const body = JSON.parse((await readBody(req)) || '{}') as {
        input?: string | string[];
        stream?: boolean;
      };
      if (path === '/embeddings') {
        const inputs = Array.isArray(body.input) ? body.input : [body.input ?? ''];
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            data: inputs.map((text, index) => ({ index, embedding: vector(text) })),
            usage: { prompt_tokens: 10, total_tokens: 10 },
          }),
        );
        return;
      }
      if (path === '/chat/completions') {
        res.setHeader('content-type', 'text/event-stream');
        const words = ANSWER.split(' ');
        for (const [i, word] of words.entries()) {
          const content = i === 0 ? word : ` ${word}`;
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
        }
        res.write(
          `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 12 } })}\n\n`,
        );
        res.end('data: [DONE]\n\n');
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    })();
  });
  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => resolve(server)));
}

let provider: Server;
test.beforeAll(async () => {
  provider = await startMockProvider();
});
test.afterAll(() => {
  provider.close();
});

async function csrf(request: APIRequestContext): Promise<string> {
  const state = await request.storageState();
  return state.cookies.find((c) => c.name === '_cn_csrf')?.value ?? '';
}

test('sign up, connect a key, teach the bot, embed it, and a visitor gets a cited answer', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  // The page's own request context, so the browser and the API calls share one session.
  const request = page.request;
  const origin = new URL(baseURL ?? 'http://localhost:3000').origin;
  const suffix = randomBytes(4).toString('hex');

  // 1. The customer has an account (billing is not built, so signup stands in for purchase).
  const signup = await request.post('/api/v1/auth/signup', {
    headers: { origin },
    data: {
      email: `journey-${suffix}@example.test`,
      password: 'correct-horse-battery-staple',
      accountName: `Journey Co ${suffix}`,
    },
  });
  expect(signup.ok(), await signup.text()).toBe(true);
  const headers = { 'x-cn-csrf': await csrf(request), origin };

  // 2. They connect their own AI key (chat + embedding), pointing at the provider.
  const keyBody = {
    provider: 'openai_compatible',
    baseUrl: `http://127.0.0.1:${PORT}/v1`,
    secret: 'sk-journey-test-key',
  };
  const chatKey = await request.post('/api/v1/keys', {
    headers,
    data: { ...keyBody, kind: 'chat', label: 'Chat key' },
  });
  expect(chatKey.ok(), await chatKey.text()).toBe(true);
  const embedKey = await request.post('/api/v1/keys', {
    headers,
    data: { ...keyBody, kind: 'embedding', label: 'Embedding key' },
  });
  expect(embedKey.ok(), await embedKey.text()).toBe(true);
  const chatKeyId = ((await chatKey.json()) as { id: string }).id;
  const embeddingKeyId = ((await embedKey.json()) as { id: string }).id;

  // 3. They create a bot and teach it.
  const created = await request.post('/api/v1/bots', {
    headers,
    data: { name: 'Helper', slug: `helper-${suffix}`, template: 'support', status: 'published' },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const botId = ((await created.json()) as { bot: { id: string } }).bot.id;
  const patched = await request.patch(`/api/v1/bots/${botId}`, {
    headers,
    data: {
      provider: 'openai_compatible',
      model: 'gpt-4o-mini',
      embeddingModel: 'text-embedding-3-small',
      chatKeyId,
      embeddingKeyId,
      aiEnabled: true,
      strictness: 'strict',
      cache: { enabled: false, ttlHours: 24 },
    },
  });
  expect(patched.ok(), await patched.text()).toBe(true);

  const source = await request.post(`/api/v1/bots/${botId}/sources`, {
    headers,
    data: {
      type: 'text',
      title: 'Refund policy',
      text: 'Refund policy: customers can request a full refund within 14 days of purchase.',
    },
  });
  expect(source.ok(), await source.text()).toBe(true);
  const sourceId = ((await source.json()) as { source: { id: string } }).source.id;
  await expect
    .poll(
      async () => {
        const res = await request.get(`/api/v1/bots/${botId}/sources`);
        const list = (await res.json()) as { sources: { id: string; status: string }[] };
        return list.sources.find((s) => s.id === sourceId)?.status;
      },
      { timeout: 45_000, intervals: [500] },
    )
    .toBe('ready');

  // 4. In the browser: the dashboard hands them the snippet.
  await page.goto(`/app/bots/${botId}/embed`);
  const snippet = await page.locator('pre code').first().innerText();
  expect(snippet).toContain(botId);

  // 5. They paste it on their own site (a page that contains the snippet and nothing else).
  await page.route('**/__our-website', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html lang="en"><head><title>Our website</title></head><body><h1>Our website</h1>${snippet}</body></html>`,
    }),
  );
  await page.goto('/__our-website');

  // 6. A visitor opens the chat and asks.
  const widget = page.locator('cn-widget');
  await widget.getByRole('button', { name: /chat/i }).click();
  await page.getByRole('textbox', { name: 'Message' }).fill('What is your refund policy?');
  await page.keyboard.press('Enter');

  // 7. A grounded answer streams back, with a citation to the page that was taught.
  await expect(widget.getByText('Refunds are available within 14 days of purchase')).toBeVisible({
    timeout: 20_000,
  });
  await expect(widget.getByText('Refund policy').first()).toBeVisible();

  // 8. The owner sees the exchange in the dashboard.
  await page.goto(`/app/bots/${botId}/conversations`);
  await page
    .getByRole('region', { name: 'Conversations' })
    .getByRole('listitem')
    .first()
    .getByRole('link')
    .click();
  await expect(page.getByText('What is your refund policy?').first()).toBeVisible({
    timeout: 10_000,
  });
  await expect(
    page.getByText('Refunds are available within 14 days of purchase').first(),
  ).toBeVisible();
});
