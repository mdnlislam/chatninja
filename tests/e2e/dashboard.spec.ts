/**
 * docs/09-dashboard.md acceptance D1–D3, and the axe AA pass docs/17 § UI definition of
 * done requires on every screen this epic touched.
 *
 * D1 is "create bot → add site → publish → embed snippet copied in under 15 minutes by a
 * new user", which is a usability run with a human and a stopwatch. What is automatable is
 * the FLOW — that a new account can walk it end to end without leaving the dashboard and
 * without a dead end — so that is what this asserts. The stopwatch stays a founder task.
 *
 * D2 (strictness reflected in the playground immediately) and D3 ("add as Q&A" creates an
 * authoritative chunk) both need a live provider key, so the parts that need a model live
 * in the integration suite; what is checked here is that the UI carries the setting through.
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

test('D1: a new account can create a bot, add a source and copy the embed snippet', async ({
  page,
}) => {
  await signUpAndIn(page);

  // The empty state names the next action, rather than leaving a new user on a blank page.
  await expect(page.getByText('No bots yet')).toBeVisible();
  await page.getByRole('button', { name: 'Create your first bot' }).click();

  await page.getByLabel('Name').fill('Support assistant');
  await page.getByRole('button', { name: 'Create bot' }).click();

  // Creating opens the workspace on Sources: an empty bot's next action is always content.
  await page.waitForURL('**/app/bots/*/sources');
  await expect(page.getByRole('heading', { name: 'Add content' })).toBeVisible();

  // The bot has no embedding key, and the page says so rather than accepting a source that
  // could never be indexed.
  await expect(page.getByText(/no embedding key/i)).toBeVisible();

  await page.getByLabel('Start URL').fill('https://example.com');
  await page.getByRole('button', { name: 'Add source' }).click();
  await expect(page.getByRole('cell', { name: 'example.com' })).toBeVisible();

  // Publish, then copy the snippet. Scoped to the workspace nav: the sidebar has a
  // "Settings" link too, and an unscoped locator matches both.
  const tabs = page.getByRole('navigation', { name: 'Bot sections' });
  await tabs.getByRole('link', { name: 'Settings' }).click();
  await page.getByLabel('Status').selectOption('published');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();

  await tabs.getByRole('link', { name: 'Embed' }).click();
  const snippet = page.getByText('window.CN_BOT_ID');
  await expect(snippet).toBeVisible();
  await expect(page.getByText('/widget/v1/cn.js')).toBeVisible();
});

test('D2: the playground carries a strictness override without changing the bot', async ({
  page,
}) => {
  await signUpAndIn(page);
  await page.getByRole('button', { name: 'Create your first bot' }).click();
  await page.getByLabel('Name').fill('Strictness bot');
  await page.getByRole('button', { name: 'Create bot' }).click();
  await page.waitForURL('**/app/bots/*/sources');

  // The bot's saved strictness is Balanced by default.
  const tabs = page.getByRole('navigation', { name: 'Bot sections' });
  await tabs.getByRole('link', { name: 'Behavior' }).click();
  await expect(page.getByRole('radio', { name: 'Balanced' })).toBeChecked();

  await tabs.getByRole('link', { name: 'Playground' }).click();
  await page.getByLabel('Strictness for this test').selectOption('strict');

  // Back to Behavior: the override was per-request and did not touch the bot.
  await tabs.getByRole('link', { name: 'Behavior' }).click();
  await expect(page.getByRole('radio', { name: 'Balanced' })).toBeChecked();
});

test('D3: a question can be turned into an authoritative Q&A source', async ({ page }) => {
  await signUpAndIn(page);
  await page.getByRole('button', { name: 'Create your first bot' }).click();
  await page.getByLabel('Name').fill('Q and A bot');
  await page.getByRole('button', { name: 'Create bot' }).click();
  await page.waitForURL('**/app/bots/*/sources');

  await page.getByLabel('Type').selectOption('qna');
  await page.getByLabel('Question').fill('Do you offer refunds?');
  await page.getByLabel('Answer').fill('Yes, within 30 days of purchase.');
  await page.getByRole('button', { name: 'Add source' }).click();

  await expect(page.getByRole('cell', { name: 'Do you offer refunds?' })).toBeVisible();
  // A Q&A is one authoritative chunk (docs/05 acceptance I4); the row records the type.
  await expect(page.getByRole('cell', { name: 'qna', exact: false })).toBeVisible();
});

test('every dashboard screen passes axe at AA', async ({ page }) => {
  await signUpAndIn(page);

  await expectNoAxeViolations(page);

  await page.getByRole('button', { name: 'Create your first bot' }).click();
  await expectNoAxeViolations(page);
  await page.getByLabel('Name').fill('Axe bot');
  await page.getByRole('button', { name: 'Create bot' }).click();
  await page.waitForURL('**/app/bots/*/sources');

  const tabs = page.getByRole('navigation', { name: 'Bot sections' });
  for (const tab of [
    'Sources',
    'Behavior',
    'Playground',
    'Embed',
    'Conversations',
    'Leads',
    'Handoff',
    'Settings',
  ]) {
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
    ['/app/settings/keys', 'Add a key'],
    ['/app/settings/identity', 'Verified visitors'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await expectNoAxeViolations(page);
  }
});
