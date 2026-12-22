/**
 * Email reaches a real inbox (Mailpit) and the link in it works.
 *
 * Run with E2E_MAILPIT=1 and Mailpit on :1025 (SMTP) / :8025 (API). Skipped otherwise, so the
 * default suite stays hermetic.
 */
import { randomBytes } from 'node:crypto';

import { expect, test, type APIRequestContext } from '@playwright/test';

const MAILPIT = process.env['MAILPIT_URL'] ?? 'http://127.0.0.1:8025';
test.skip(!process.env['E2E_MAILPIT'], 'needs E2E_MAILPIT=1 and a running Mailpit');

interface Summary {
  ID: string;
  Subject: string;
}

async function waitForMail(
  request: APIRequestContext,
  to: string,
): Promise<{ subject: string; text: string }> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const list = await request.get(`${MAILPIT}/api/v1/search`, {
      params: { query: `to:${to}` },
    });
    const { messages } = (await list.json()) as { messages: Summary[] };
    const first = messages[0];
    if (first) {
      const full = await request.get(`${MAILPIT}/api/v1/message/${first.ID}`);
      const body = (await full.json()) as { Text: string };
      return { subject: first.Subject, text: body.Text };
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`no email for ${to} arrived in Mailpit`);
}

const firstUrl = (text: string): string => {
  const match = /https?:\/\/\S+/.exec(text);
  if (!match) throw new Error(`no link in email:\n${text}`);
  return match[0];
};

test('a magic-link email arrives and its link signs the user in', async ({
  page,
  request,
  baseURL,
}) => {
  const email = `mail-${randomBytes(4).toString('hex')}@example.test`;
  const origin = new URL(baseURL ?? 'http://localhost:3000').origin;
  const signup = await request.post('/api/v1/auth/signup', {
    headers: { origin },
    data: { email, password: 'correct-horse-battery-staple', accountName: 'Mail Co' },
  });
  expect(signup.ok(), await signup.text()).toBe(true);
  await request.post('/api/v1/auth/logout', { headers: { origin } }).catch(() => undefined);

  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();

  const mail = await waitForMail(request, email);
  expect(mail.subject).toBe('Your Chat Ninja sign-in link');

  await page.goto(firstUrl(mail.text));
  // One deliberate click: mail scanners open links, so the page must not spend the token itself.
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/app/);
  await expect(page.getByText(email)).toBeVisible();
});

test('an unknown address receives no email (no account oracle)', async ({ page, request }) => {
  const email = `ghost-${randomBytes(4).toString('hex')}@example.test`;
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await page.waitForTimeout(1500);
  const list = await request.get(`${MAILPIT}/api/v1/search`, { params: { query: `to:${email}` } });
  expect(((await list.json()) as { messages: unknown[] }).messages).toHaveLength(0);
});

test('a team invite email arrives at the invitee with a link', async ({ request, baseURL }) => {
  const suffix = randomBytes(4).toString('hex');
  const origin = new URL(baseURL ?? 'http://localhost:3000').origin;
  await request.post('/api/v1/auth/signup', {
    headers: { origin },
    data: {
      email: `owner-${suffix}@example.test`,
      password: 'correct-horse-battery-staple',
      accountName: `Invite Co ${suffix}`,
    },
  });
  const state = await request.storageState();
  const csrf = state.cookies.find((c) => c.name === '_cn_csrf')?.value ?? '';
  const invitee = `agent-${suffix}@example.test`;
  const res = await request.post('/api/v1/members', {
    headers: { 'x-cn-csrf': csrf, origin },
    data: { email: invitee, role: 'agent' },
  });
  expect(res.ok(), await res.text()).toBe(true);

  const mail = await waitForMail(request, invitee);
  expect(mail.subject).toBe('You have been invited to Chat Ninja');
  expect(firstUrl(mail.text)).toMatch(/^https?:\/\//);
});
