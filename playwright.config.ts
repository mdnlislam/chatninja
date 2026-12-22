import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env['PLAYWRIGHT_BASE_URL'] ?? 'http://localhost:3000';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  workers: 1,
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: process.env['PLAYWRIGHT_NO_SERVER']
    ? undefined
    : {
        command: 'pnpm --filter @chatninja/web start',
        url: `${baseURL}/api/healthz`,
        reuseExistingServer: !process.env['CI'],
        timeout: 120_000,
        /*
         * `next start` sets NODE_ENV=production itself, and the env schema's production
         * guards then demand COOKIE_DOMAIN, SENTRY_DSN and CLAMAV_HOST — none of which a
         * developer or CI has. Without APP_ENV the whole suite fails with a 500 on the
         * first request that touches env(), which reads as a product bug and is not one.
         * The security harness (tests/setup/app-server.ts) has always done this; this is
         * the same deployment, so it gets the same answer.
         */
        env: {
          APP_ENV: 'test',
          // E2E_MAILPIT=1 sends real SMTP to a local Mailpit so email.spec.ts can read it.
          EMAIL_PROVIDER: process.env['E2E_MAILPIT'] ? 'smtp' : 'console',
          ...(process.env['E2E_MAILPIT'] ? { SMTP_URL: 'smtp://127.0.0.1:1025' } : {}),
          ALLOW_PRIVATE_FETCH: 'true',
        },
      },
});
