/**
 * docs/18-testing-qa.md § Layers 4 (E2E) · docs/11 § Onboarding.
 *
 * Drives the real browser through the real sign-in form, so the pieces the API suites stub
 * out — the CSRF cookie being readable by client JavaScript, the redirect after login, the
 * session surviving a navigation — are exercised end to end.
 */
import { randomBytes } from 'node:crypto';

import { expect, test } from '@playwright/test';

const password = 'correct-horse-battery-staple';

function uniqueEmail(): string {
  return `e2e-${randomBytes(4).toString('hex')}@example.test`;
}

test('a new account can sign up, sign in and reach the dashboard', async ({ page, request }) => {
  const email = uniqueEmail();

  // Signing up through the API keeps this test about the sign-in flow; E6 adds the
  // sign-up screen (docs/09 § Empty states and onboarding).
  const signup = await request.post('/api/v1/auth/signup', {
    data: { email, password, accountName: 'E2E Test Co' },
    headers: { origin: new URL(page.url() || 'http://localhost:3000').origin },
  });
  expect(signup.status()).toBe(201);

  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in to Chat Ninja' })).toBeVisible();

  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await page.waitForURL('**/app');
  // E6 replaced the E1 stub: the page's heading is the section (Bots), and the account name
  // and signed-in address live in the sidebar.
  await expect(page.getByRole('heading', { name: 'Bots' })).toBeVisible();
  await expect(page.getByText('E2E Test Co')).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
});

test('the whole sign-in flow works with the keyboard alone', async ({ page, request }) => {
  const email = uniqueEmail();
  await request.post('/api/v1/auth/signup', {
    data: { email, password, accountName: 'Keyboard Co' },
  });

  await page.goto('/login');
  await page.keyboard.press('Tab');
  await page.keyboard.type(email);
  await page.keyboard.press('Tab');
  await page.keyboard.type(password);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');

  await page.waitForURL('**/app');
  await expect(page.getByText('Keyboard Co')).toBeVisible();
});

test('requesting a magic link never reveals whether the address exists', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('definitely-not-registered@example.test');
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();

  // docs/16 § Abuse controls: the same answer for a known and an unknown address.
  await expect(page.getByRole('status')).toHaveText(
    'If that address has an account, a sign-in link is on its way.',
  );
});

test('an unauthenticated visitor is redirected away from the dashboard', async ({ page }) => {
  await page.goto('/app');
  await page.waitForURL(/\/login/);
  await expect(page.getByRole('heading', { name: 'Sign in to Chat Ninja' })).toBeVisible();
});
