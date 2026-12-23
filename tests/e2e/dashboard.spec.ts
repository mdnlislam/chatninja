/**
 * docs/09-dashboard.md acceptance D1, and the axe AA pass docs/17 § UI definition of
 * done requires on every screen this epic touched.
 *
 * D1 is "create bot → add site → publish → embed snippet copied in under 15 minutes by a
 * new user", which is a usability run with a human and a stopwatch. What is automatable is
 * the FLOW — that a new account can walk it end to end without leaving the dashboard and
 * without a dead end — so that is what this asserts. The stopwatch stays a founder task.
 */
import { randomBytes } from 'node:crypto';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const PASSWORD = 'correct-horse-battery-staple';

async function signUpAndIn(page: Page): Promise<{ email: string }> {
  const suffix = randomBytes(4).toString('hex');
  const email = `dash-${suffix}@example.test`;

  await page.goto('/login');
  await page.request.post('/api/v1/auth/signup', {
    headers: { origin: new URL(page.url()).origin },
    data: { email, password: PASSWORD, accountName: `Dash Co ${suffix}` },
  });

  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/app');

  return { email };
}

async function createBot(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Create your first bot' }).click();
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'Create bot' }).click();
  await page.waitForURL('**/app/bots/*/embed');
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  // The failing NODE, not just the rule: "color-contrast failed somewhere on this page" is
  // not something anyone can act on.
  expect(
    results.violations.flatMap((violation) =>
      violation.nodes.map(
        (node) => `${violation.id} @ ${node.target.join(' ')}: ${node.failureSummary ?? ''}`,
      ),
    ),
  ).toEqual([]);
}

test('D1: a new account can create a live chat bot and copy the embed snippet', async ({
  page,
}) => {
  await signUpAndIn(page);

  // The empty state names the next action, rather than leaving a new user on a blank page.
  await expect(page.getByText('No bots yet')).toBeVisible();
  await createBot(page, 'My shop');

  // It lands on the snippet, already published.
  await expect(page.getByText('window.CN_BOT_ID')).toBeVisible();
  await expect(page.getByText('/widget/v1/cn.js')).toBeVisible();
  await expect(page.getByText('published', { exact: true })).toBeVisible();
  const tabs = page.getByRole('navigation', { name: 'Bot sections' });
  await expect(tabs.getByRole('link')).toHaveText([
    'Conversations',
    'Embed',
    'Replies',
    'Leads',
    'Settings',
  ]);
});

test('every dashboard screen passes axe at AA', async ({ page }) => {
  await signUpAndIn(page);

  await expectNoAxeViolations(page);

  await page.getByRole('button', { name: 'Create your first bot' }).click();
  await expectNoAxeViolations(page);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await createBot(page, 'Axe bot');

  const tabs = page.getByRole('navigation', { name: 'Bot sections' });
  for (const tab of ['Embed', 'Conversations', 'Leads', 'Replies', 'Settings']) {
    await tabs.getByRole('link', { name: tab, exact: true }).click();
    await expect(tabs.getByRole('link', { name: tab, exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expectNoAxeViolations(page);
  }

  for (const [path, heading] of [
    ['/app/settings', 'Account'],
    ['/app/settings/team', 'Invite someone'],
    ['/app/settings/identity', 'Verified visitors'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await expectNoAxeViolations(page);
  }
});
