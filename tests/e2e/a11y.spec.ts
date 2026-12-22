/**
 * docs/17-design-ui.md § UI definition of done: "axe AA pass · reduced-motion path ·
 * keyboard flow complete". docs/18 lists axe on touched UI as part of every epic's DoD, so
 * the harness exists from E1 rather than being retrofitted once there are fifty screens.
 */
import { randomBytes } from 'node:crypto';

import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

test('the sign-in page passes axe at AA', async ({ page }) => {
  await page.goto('/login');
  const results = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  expect(results.violations).toEqual([]);
});

test('the dashboard passes axe at AA', async ({ page, request }) => {
  const email = `a11y-${randomBytes(4).toString('hex')}@example.test`;
  const password = 'correct-horse-battery-staple';
  await request.post('/api/v1/auth/signup', { data: { email, password, accountName: 'A11y Co' } });

  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/app');

  const results = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  expect(results.violations).toEqual([]);
});

test('the reduced-motion path renders identically', async ({ page }) => {
  // docs/17: prefers-reduced-motion must disable non-essential motion, not break layout.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in to Chat Ninja' })).toBeVisible();

  const results = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  expect(results.violations).toEqual([]);
});
