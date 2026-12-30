/**
 * Live chat end to end: the real widget on a customer page on one side, the dashboard inbox on
 * the other. docs/12 acceptance X3 and X4, on a bot exactly as it is created.
 */
import { randomBytes } from 'node:crypto';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';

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

/** Signs up an owner and opens a customer page with their widget on it, as a visitor. */
async function ownerAndVisitor(owner: Page, browser: Browser, baseURL: string) {
  const suffix = randomBytes(4).toString('hex');
  const headers = { origin: baseURL };
  await owner.request.post('/api/v1/auth/signup', {
    headers,
    data: {
      email: `live-${suffix}@example.test`,
      password: 'correct-horse-battery-staple',
      accountName: `Live Co ${suffix}`,
    },
  });
  const csrf = (await owner.context().cookies()).find((cookie) => cookie.name === '_cn_csrf');
  const created = await owner.request.post('/api/v1/bots', {
    headers: { ...headers, 'x-cn-csrf': decodeURIComponent(csrf!.value) },
    data: { name: 'Live', slug: `live-${suffix}` },
  });
  const botId = ((await created.json()) as { bot: { id: string } }).bot.id;

  const visitorContext = await browser.newContext({ baseURL });
  const visitor = await visitorContext.newPage();
  await visitor.route(`**${FIXTURE_PATH}`, (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html lang="en"><head><title>Shop</title></head><body><h1>Shop</h1>
        <script>window.CN_BOT_ID=${JSON.stringify(botId)};</script>
        <script async src="/widget/v1/cn.js"></script></body></html>`,
    }),
  );
  return { botId, visitor, visitorContext };
}

/** How far a scrolling list is from its end. */
const fromBottom = (log: Locator): Promise<number> =>
  log.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight);

/** True once the picture has really been decoded, not merely placed on the page. */
const isLoaded = (image: Locator): Promise<boolean> =>
  image.evaluate((node) => (node as HTMLImageElement).naturalWidth > 0);

test('a visitor and the owner send each other files', async ({ page: owner, browser, baseURL }) => {
  test.setTimeout(120_000);
  const { botId, visitor, visitorContext } = await ownerAndVisitor(owner, browser, baseURL!);
  await owner.goto('/app');
  const photo = await owner.screenshot();

  await visitor.goto(FIXTURE_PATH);
  const widget = visitor.locator('cn-widget');
  await widget.locator('.cn-launcher').click();
  const attach = widget.locator('input[type=file]');
  const tray = widget.getByRole('list', { name: 'Files to send' });
  const sendButton = widget.getByRole('button', { name: 'Send message' });

  // Refused at once, with a reason, and the chat stays usable.
  await attach.setInputFiles([
    { name: 'setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') },
    { name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('MZ not an image') },
  ]);
  await expect(tray).toContainText('This type of file cannot be sent');
  await expect(tray).toContainText('This image could not be read');
  await expect(sendButton).toBeDisabled();
  await expectAccessible(visitor);
  await widget.getByRole('button', { name: 'Remove setup.exe' }).click();
  await widget.getByRole('button', { name: 'Remove fake.png' }).click();

  // An upload cut off by the network is kept, and Retry finishes it.
  await visitor.route('**/api/v1/chat/files', (route) => route.abort());
  await attach.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: photo });
  const retry = tray.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await visitor.unroute('**/api/v1/chat/files');
  await retry.click();
  await expect(sendButton).toBeEnabled();

  // A photo with no text.
  await sendButton.click();
  await expect(tray).toHaveCount(0);
  await expect(widget.getByRole('img', { name: 'broken.png' })).toBeVisible();

  await owner.goto(`/app/bots/${botId}/conversations`);
  const row = owner.getByRole('region', { name: 'Conversations' }).getByRole('listitem').first();
  await expect(row).toContainText('Sent a photo');
  await row.getByRole('link').click();
  const thread = owner.getByRole('log', { name: 'Messages' });
  const received = thread.getByRole('img', { name: 'broken.png' });
  await expect(received).toHaveCount(1);
  await expect.poll(() => isLoaded(received)).toBe(true);
  await expect.poll(() => fromBottom(thread)).toBeLessThan(5);
  await expectAccessible(owner);

  const download = owner.waitForEvent('download');
  await thread.getByRole('link', { name: /broken\.png .*Download/ }).click();
  expect((await download).suggestedFilename()).toBe('broken.png');

  // And back: a document with text.
  await owner.locator('input[type=file]').setInputFiles({
    name: 'invoice.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7 test'),
  });
  await owner.getByRole('textbox', { name: 'Reply' }).fill('Here is your invoice');
  await owner.getByRole('button', { name: 'Send' }).click();
  await expect(thread.getByText('invoice.pdf')).toHaveCount(1);
  const invoice = widget.getByRole('link', { name: /invoice\.pdf/ });
  await expect(invoice).toBeVisible({ timeout: 10_000 });
  const fetched = await visitor.request.get((await invoice.getAttribute('href'))!);
  expect((await fetched.body()).toString()).toBe('%PDF-1.7 test');

  // Still there after a reload, now from storage instead of this browser's memory.
  await visitor.reload();
  await widget.locator('.cn-launcher').click();
  const restored = widget.getByRole('img', { name: 'broken.png' });
  await expect(restored).toBeVisible();
  await expect.poll(() => isLoaded(restored)).toBe(true);
  await expect.poll(() => fromBottom(widget.locator('.cn-log'))).toBeLessThan(5);
  await expect(widget.getByText('Here is your invoice')).toBeVisible();
  await expectAccessible(visitor);
  await visitor.screenshot({ path: 'test-results/files-widget.png' });
  await owner.screenshot({ path: 'test-results/files-inbox.png' });

  // Signed out, the inbox address of the photo opens nothing.
  const source = await received.getAttribute('src');
  expect((await visitor.request.get(source!)).status()).toBe(401);
  await visitorContext.close();
});

test('a visitor and the owner chat live, across a network drop and a reload', async ({
  page: owner,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const { botId, visitor, visitorContext } = await ownerAndVisitor(owner, browser, baseURL!);

  await owner.goto(`/app/bots/${botId}/handoff`);
  await owner.getByLabel('Minutes to wait before emailing').fill('1');
  await owner.getByRole('button', { name: 'Save reply settings' }).click();
  await expect(owner.getByText('Reply settings saved')).toBeVisible();
  await expectAccessible(owner);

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
  // Shown before it is stored; the order checked at the end depends on it being stored first.
  await expect(thread.getByText('Sending…')).toHaveCount(0);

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
