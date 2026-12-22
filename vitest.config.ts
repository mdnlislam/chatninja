import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'vitest/config';

// undici 8.0.3+ / jsdom: Node 20.20 has no worker_threads.markAsUncloneable.
const workerThreads = createRequire(import.meta.url)('node:worker_threads') as {
  markAsUncloneable?: (value: unknown) => void;
};
if (typeof workerThreads.markAsUncloneable !== 'function') {
  workerThreads.markAsUncloneable = () => undefined;
}

// Integration and security projects read real service URLs from .env.
loadEnv({ path: fileURLToPath(new URL('.env', import.meta.url)), quiet: true });

// Must mirror the `exports` map in each package.json: Vitest resolves these aliases, not
// the package manifest, so a subpath missing here fails only under test.
const alias = {
  '@chatninja/shared/crypto': fileURLToPath(
    new URL('packages/shared/src/crypto/aesgcm.ts', import.meta.url),
  ),
  '@chatninja/core/vault': fileURLToPath(
    new URL('packages/core/src/vault/index.ts', import.meta.url),
  ),
  '@chatninja/core/queue': fileURLToPath(
    new URL('packages/core/src/queue/index.ts', import.meta.url),
  ),
  '@chatninja/core/email': fileURLToPath(
    new URL('packages/core/src/email/index.ts', import.meta.url),
  ),
  '@chatninja/core/entitlements': fileURLToPath(
    new URL('packages/core/src/entitlements/index.ts', import.meta.url),
  ),
  '@chatninja/core/storage': fileURLToPath(
    new URL('packages/core/src/storage/index.ts', import.meta.url),
  ),
  '@chatninja/db/context': fileURLToPath(new URL('packages/db/src/context.ts', import.meta.url)),
  '@chatninja/db/models': fileURLToPath(
    new URL('packages/db/src/models/index.ts', import.meta.url),
  ),
  '@chatninja/shared': fileURLToPath(new URL('packages/shared/src/index.ts', import.meta.url)),
  '@chatninja/db': fileURLToPath(new URL('packages/db/src/index.ts', import.meta.url)),
  '@chatninja/core': fileURLToPath(new URL('packages/core/src/index.ts', import.meta.url)),
  '@chatninja/llm': fileURLToPath(new URL('packages/llm/src/index.ts', import.meta.url)),
};

export default defineConfig({
  test: {
    // Coverage is scoped to the packages E1 actually ships logic in.
    // packages/llm is empty until E2, which is when its threshold is added.
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['packages/db/src/**', 'packages/core/src/**', 'packages/shared/src/**'],
      exclude: ['**/*.test.ts', '**/*.int.test.ts', '**/index.ts', 'packages/db/src/seed/**'],
      thresholds: { lines: 85, functions: 85, statements: 85, branches: 80 },
    },
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'unit',
          environment: 'node',
          // .env sets a chatty level for development; test output should be assertions only.
          env: { LOG_LEVEL: 'silent', APP_ENV: 'test', ALLOW_PRIVATE_FETCH: 'true' },
          include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'tests/smoke/**/*.test.ts'],
          exclude: ['**/node_modules/**', '**/*.int.test.ts', '**/dist/**'],
          setupFiles: ['tests/setup/undici-polyfill.ts'],
        },
      },
      {
        resolve: { alias },
        test: {
          name: 'integration',
          environment: 'node',
          include: [
            'tests/integration/**/*.test.ts',
            'packages/**/*.int.test.ts',
            'apps/**/*.int.test.ts',
          ],
          exclude: ['**/node_modules/**', '**/dist/**'],
          globalSetup: ['tests/setup/global-integration.ts'],
          setupFiles: ['tests/setup/undici-polyfill.ts', 'tests/setup/integration-setup.ts'],
          hookTimeout: 60_000,
          testTimeout: 30_000,
          fileParallelism: false,
        },
      },
      {
        resolve: { alias },
        test: {
          name: 'security',
          environment: 'node',
          include: ['tests/security/**/*.spec.ts'],
          exclude: ['**/node_modules/**'],
          globalSetup: ['tests/setup/global-integration.ts', 'tests/setup/app-server.ts'],
          setupFiles: ['tests/setup/undici-polyfill.ts', 'tests/setup/integration-setup.ts'],
          hookTimeout: 120_000,
          testTimeout: 60_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
