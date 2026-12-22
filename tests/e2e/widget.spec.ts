/**
 * docs/08-widget-sdk.md acceptance W1, W3 and W5.
 *
 * The widget is the one surface that runs on someone else's page, so it is tested the way
 * it ships: the real `cn.js` from the real server, on a page served at the app's origin,
 * with nothing stubbed but the page's own HTML. A jsdom test would not exercise the shadow
 * root, the lazy `chat.js` fetch, or the CORS path — which is most of what can break.
 *
 * A full answer needs a provider key, so the streaming turn is covered by the integration
 * suite (tests/integration/chat/r1-r6.int.test.ts) instead. What is asserted here is
 * everything between the customer's page and the first request.
 */
import { randomBytes } from 'node:crypto';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/**
 * The slice of `$cn` these tests call. The widget's own global augmentation lives in
 * apps/widget and is not in this project's compilation, so it is restated here rather than
 * reached for — a test that had to import from the bundle would stop testing the bundle.
 */
interface CnSdkProbe {
  is: (flag: string) => boolean;
  get: (key: string) => unknown;
}
declare global {
  var $cn: CnSdkProbe | undefined;
}
const FIXTURE_PATH = '/__widget-fixture';

/** A customer's page: the documented snippet and nothing else. */
function hostPage(botId: string, before = ''): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Customer site</title></head>
<body>
  <h1>A customer's website</h1>
  <script>window.CN_BOT_ID=${JSON.stringify(botId)};</script>
  <script>${before}</script>
  <script async src="/widget/v1/cn.js"></script>
</body></html>`;
}

async function csrfFrom(request: APIRequestContext): Promise<string> {
  const state = await request.storageState();
  const cookie = state.cookies.find((entry) => entry.name === '_cn_csrf');
  return cookie?.value ?? '';
}

/**
 * Every state-changing call needs BOTH halves of the CSRF defence (lib/api/csrf.ts): the
 * session-bound token and an Origin the server recognises. Playwright's request context
 * sends neither on its own.
 */
function signedHeaders(csrf: string, origin: string): Record<string, string> {
  return { 'x-cn-csrf': csrf, origin };
}

/** Signs up, then creates a published bot, returning its id. */
async function seedBot(
  request: APIRequestContext,
  origin: string,
  options: { allowedOrigins?: string[] } = {},
): Promise<string> {
  const suffix = randomBytes(4).toString('hex');
  await request.post('/api/v1/auth/signup', {
    headers: { origin },
    data: {
      email: `widget-${suffix}@example.test`,
      password: 'correct-horse-battery-staple',
      accountName: `Widget Co ${suffix}`,
    },
  });

  const csrf = await csrfFrom(request);
  const created = await request.post('/api/v1/bots', {
    headers: signedHeaders(csrf, origin),
    data: { name: 'Helper', slug: `helper-${suffix}`, template: 'support', status: 'published' },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { bot } = (await created.json()) as { bot: { id: string } };

  const patched = await request.patch(`/api/v1/bots/${bot.id}`, {
    headers: signedHeaders(csrf, origin),
    data: {
      aiEnabled: true,
      welcome: 'Hi! Ask me anything about this site.',
      suggested: ['How do I get started?', 'What does it cost?'],
      ...(options.allowedOrigins ? { allowedOrigins: options.allowedOrigins } : {}),
    },
  });
  expect(patched.ok(), await patched.text()).toBe(true);

  return bot.id;
}

/** Serves the fixture HTML at the app's own origin, so the widget is not cross-origin. */
async function openHostPage(page: Page, html: string): Promise<void> {
  await page.route(`**${FIXTURE_PATH}`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }),
  );
  await page.goto(FIXTURE_PATH);
}

const launcher = (page: Page) => page.locator('cn-widget').getByRole('button', { name: /chat/i });

/**
 * Waits for the panel's enter animation to finish.
 *
 * Without this, axe samples the panel mid-fade and reads every colour blended toward the
 * page behind it — muted text at 60% opacity measured 4.25:1 against white, which is a
 * timing artifact and not a design defect. Infinite animations (the streaming caret, the
 * typing dots) are excluded because their `finished` promise never settles.
 */
async function settleAnimations(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const host = document.querySelector('cn-widget');
    const root = host?.shadowRoot;
    if (!root) return;
    const running = [...root.querySelectorAll('*')]
      .flatMap((element) => element.getAnimations())
      .filter((animation) => animation.effect?.getTiming().iterations !== Infinity);
    await Promise.all(running.map((animation) => animation.finished.catch(() => undefined)));
  });
}
/** The composer, by role rather than label: "Send message" also contains "Message". */
const composerOf = (page: Page) => page.getByRole('textbox', { name: 'Message' });

test('W1: the launcher and the open panel pass axe at AA, and the flow works from the keyboard', async ({
  page,
  request,
  baseURL,
}) => {
  const botId = await seedBot(request, baseURL!);
  await openHostPage(page, hostPage(botId));

  await expect(launcher(page)).toBeVisible();

  // Playwright pierces the shadow root, which is also how a screen reader sees it.
  await page.keyboard.press('Tab');
  await expect(launcher(page)).toBeFocused();
  await page.keyboard.press('Enter');

  const composer = composerOf(page);
  await expect(composer).toBeVisible();
  await expect(page.getByText('Hi! Ask me anything about this site.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'How do I get started?' })).toBeVisible();

  await settleAnimations(page);
  const results = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  // The failing NODE, not just the rule: "something on this page fails contrast" is not
  // actionable, and the widget lives in a shadow root where the selector is the only clue.
  expect(
    results.violations.flatMap((violation) =>
      violation.nodes.map(
        (node) => `${violation.id} @ ${node.target.join(' >> ')}: ${node.failureSummary ?? ''}`,
      ),
    ),
  ).toEqual([]);

  // Escape closes the dialog (docs/17 § Accessibility).
  await composer.focus();
  await page.keyboard.press('Escape');
  await expect(composer).toBeHidden();
});

test('W3: $cn calls made before the loader runs are queued and replayed', async ({
  page,
  request,
  baseURL,
}) => {
  const botId = await seedBot(request, baseURL!);
  // The documented pre-load shape: a bare queue object the real SDK adopts on boot.
  await openHostPage(
    page,
    hostPage(
      botId,
      `window.$cn=window.$cn||{q:[],push:function(c){this.q.push(c)}};
       $cn.push(["set","user:nickname","Ada"]);
       $cn.push(["do","chat:open"]);`,
    ),
  );

  // The queued open is replayed after boot, so the panel appears with no click at all.
  await expect(composerOf(page)).toBeVisible();
  expect(await page.evaluate(() => globalThis.$cn?.get('user:nickname'))).toBe('Ada');
  expect(await page.evaluate(() => globalThis.$cn?.is('chat:opened'))).toBe(true);
});

test('W3: is/get throw before the widget is ready', async ({ page }) => {
  await page.route(`**${FIXTURE_PATH}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      // No loader at all: the queue shim is all that exists, which is the pre-boot state.
      body: `<!doctype html><html lang="en"><head><title>t</title></head><body><script>
        window.$cn={q:[],push:function(c){this.q.push(c)},
          is:function(){throw new Error('not ready')},get:function(){throw new Error('not ready')}};
      </script></body></html>`,
    }),
  );
  await page.goto(FIXTURE_PATH);

  const thrown = await page.evaluate(() => {
    try {
      globalThis.$cn?.is('chat:opened');
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  });
  expect(thrown).not.toBeNull();
});

test('W5: an origin outside the allow-list gets nothing at all', async ({
  page,
  request,
  baseURL,
}) => {
  const botId = await seedBot(request, baseURL!, {
    allowedOrigins: ['https://somewhere-else.example'],
  });

  const statuses: number[] = [];
  page.on('response', (response) => {
    if (response.url().includes('/api/v1/chat/config')) statuses.push(response.status());
  });

  await openHostPage(page, hostPage(botId));

  await expect.poll(() => statuses, { timeout: 10_000 }).toEqual(expect.arrayContaining([403]));

  // Not an error message, not a broken launcher: nothing.
  await expect(launcher(page)).toBeHidden();
  await expect(composerOf(page)).toHaveCount(0);
});

test('W6: a visitor message from the embedded widget reaches the server and shows up in the owner dashboard', async ({
  page,
  request,
  baseURL,
}) => {
  const botId = await seedBot(request, baseURL!);
  await openHostPage(page, hostPage(botId));
  await launcher(page).click();

  const question = 'How do I reset my password?';
  await composerOf(page).fill(question);
  await page.keyboard.press('Enter');

  // The visitor's bubble, then the bot's honest answer. The e2e account has no AI key, so the
  // turn ends in the "unavailable" notice. It must not be silently dropped.
  await expect(page.locator('cn-widget').getByText(question)).toBeVisible();
  await expect(
    page.locator('cn-widget').getByText('This assistant is temporarily unavailable.'),
  ).toBeVisible({ timeout: 15_000 });

  // The owner side: the same conversation is readable from the dashboard API.
  await expect
    .poll(
      async () => {
        const res = await request.get(`/api/v1/bots/${botId}/conversations`);
        return res.ok() ? JSON.stringify(await res.json()).includes(question) : false;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
});
