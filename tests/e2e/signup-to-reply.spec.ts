/** The shortest path a new owner takes: sign up, get a message, reply to it. */
import { randomBytes } from 'node:crypto';

import { expect, test } from '@playwright/test';

test('sign up, receive a client message in /chat, and reply', async ({ page: owner, browser }) => {
  await owner.goto('/signup');
  await owner.getByLabel('Business name').fill('My Shop');
  await owner.getByLabel('Email').fill(`first-${randomBytes(4).toString('hex')}@example.test`);
  await owner.getByLabel('Password').fill('correct-horse-battery-staple');
  await owner.getByRole('button', { name: 'Create account' }).click();
  await owner.waitForURL('**/app/bots/*/conversations');

  // The test chat opens in a tab of its own.
  const popup = owner.waitForEvent('popup');
  await owner.getByRole('link', { name: 'Open test chat' }).click();
  const client = await popup;
  const composer = client.getByRole('textbox', { name: 'Message' });
  const launcher = client.locator('cn-widget .cn-launcher');
  await expect(launcher).toBeVisible();
  if (!(await composer.isVisible())) await launcher.click();
  await composer.fill('Hello, is this available?');
  await composer.press('Enter');

  await owner.getByRole('listitem').getByRole('link').click({ timeout: 15_000 });
  await owner.getByRole('textbox', { name: 'Reply' }).fill('Yes, it is.');
  await owner.getByRole('button', { name: 'Send' }).click();
  await expect(client.locator('cn-widget').getByText('Yes, it is.')).toBeVisible({
    timeout: 15_000,
  });

  await owner.goto('/chat');
  await owner.waitForURL('**/app/bots/*/conversations');

  // Signed out, the same address leads to sign-in.
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(new URL('/chat', owner.url()).href);
  await stranger.waitForURL('**/login');
});
