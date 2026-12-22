/**
 * Live chat end to end: the real widget on a customer page on one side, the dashboard inbox on
 * the other. docs/12 acceptance X3 and X4, on a bot exactly as it is created: people answer, no AI and no key.
 */
import { randomBytes } from 'node:crypto';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const FIXTURE_PATH = '/__live-chat-fixture';

async function expectAccessible(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    results.violations.flatMap((violation) =>
      violation.nodes.map((node) => `${violation.id} @ ${node.target.join(' ')}`),
    ),
  ).toEqual([]);
}

test('a visitor and the owner chat live, across a network drop and a reload', async ({
  page: owner,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const suffix = randomBytes(4).toString('hex');
  const headers = { origin: baseURL! };
  await owner.request.post('/api/v1/auth/signup', {
    headers,
    data: {
      email: `live-${suffix}@example.test`,
      password: 'correct-horse-battery-staple',
      accountName: `Live Co ${suffix}`,
    },
  });
  const csrf = (await owner.context().cookies()).find((cookie) => cookie.name === '_cn_csrf');
  const signed = { ...headers, 'x-cn-csrf': decodeURIComponent(csrf!.value) };
  const created = await owner.request.post('/api/v1/bots', {
    headers: signed,
    data: { name: 'Live', slug: `live-${suffix}` },
  });
  const botId = ((await created.json()) as { bot: { id: string } }).bot.id;

  await owner.goto(`/app/bots/${botId}/handoff`);
  await expect(owner.getByText(/\bAI\b/)).toHaveCount(0);
  await owner.getByLabel('Minutes to wait before emailing').fill('1');
  await owner.getByRole('button', { name: 'Save reply settings' }).click();
  await expect(owner.getByText('Reply settings saved')).toBeVisible();
  await expectAccessible(owner);

  const visitorContext = await browser.newContext({ baseURL: baseURL! });
  const visitor = await visitorContext.newPage();
  await visitor.route(`**${FIXTURE_PATH}`, (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html lang="en"><head><title>Shop</title></head><body><h1>Shop</h1>
        <script>window.CN_BOT_ID=${JSON.stringify(botId)};</script>
        <script async src="/widget/v1/cn.js"></script></body></html>`,
    }),
  );
  await visitor.goto(FIXTURE_PATH);
  const widget = visitor.locator('cn-widget');
  const launcher = widget.locator('.cn-launcher');
  const composer = visitor.getByRole('textbox', { name: 'Message' });

  await launcher.click();
  await composer.fill('Do you ship to Dhaka?');
  await visitor.keyboard.press('Enter');
  await expect(widget.getByText('Do you ship to Dhaka?')).toBeVisible();
  await expect(widget.getByRole('heading', { name: /person will take it/ })).toBeVisible();

  // It appears in the inbox, unread, and opens.
  await owner.goto(`/app/bots/${botId}/conversations`);
  const row = owner.getByRole('region', { name: 'Conversations' }).getByRole('listitem').first();
  await expect(row).toContainText('Do you ship to Dhaka?');
  await expect(row).toContainText('1 unread');
  await row.getByRole('link').click();
  const thread = owner.getByRole('log', { name: 'Messages' });
  await expect(thread.getByText('Do you ship to Dhaka?')).toBeVisible();

  // The reply reaches the visitor without them doing anything.
  await owner.getByRole('textbox', { name: 'Reply' }).fill('Yes, in 3 days.');
  await owner.keyboard.press('Enter');
  await expect(thread.getByText('Yes, in 3 days.')).toHaveCount(1);
  await expect(widget.getByText('Yes, in 3 days.')).toBeVisible({ timeout: 10_000 });
  await expect(row).not.toContainText('unread');
  await expectAccessible(owner);

  // X3: a reply sent while the visitor is offline arrives once when they are back.
  await visitorContext.setOffline(true);
  await owner.getByRole('textbox', { name: 'Reply' }).fill('Shipping is free.');
  await owner.getByRole('button', { name: 'Send' }).click();
  await expect(thread.getByText('Shipping is free.')).toBeVisible();

  // X4: what the visitor types while offline is kept, marked, and sent on retry.
  await composer.fill('Great, thanks');
  await visitor.keyboard.press('Enter');
  const retry = widget.getByRole('button', { name: /Not sent/ });
  await expect(retry).toBeVisible();
  await visitorContext.setOffline(false);
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(widget.getByText('Shipping is free.')).toHaveCount(1, { timeout: 10_000 });
  await expect(thread.getByText('Great, thanks')).toHaveCount(1, { timeout: 10_000 });
  await expectAccessible(visitor);

  // A reply that lands while the visitor is on another page lights the launcher's badge.
  await visitor.goto('about:blank');
  await owner.getByRole('textbox', { name: 'Reply' }).fill('Anything else?');
  await owner.getByRole('button', { name: 'Send' }).click();
  await expect(thread.getByText('Anything else?')).toBeVisible();
  await visitor.goto(FIXTURE_PATH);
  await expect(widget.locator('.cn-unread')).toHaveText('1', { timeout: 15_000 });

  // And the whole conversation is still there, in order.
  await launcher.click();
  await expect(widget.locator('.cn-unread')).toBeHidden();
  await expect(
    widget.locator('.cn-row .cn-bubble').filter({ hasNotText: 'How can we help' }),
  ).toHaveText([
    'Do you ship to Dhaka?',
    'Yes, in 3 days.',
    'Shipping is free.',
    'Great, thanks',
    'Anything else?',
  ]);
  await visitorContext.close();
});
