import { fileURLToPath } from 'node:url';

import { config as loadEnv } from 'dotenv';
import type { NextConfig } from 'next';

import { securityHeaders } from './src/lib/security/headers';

/*
 * Next only reads .env files from the app directory, and this is a monorepo with one .env
 * at the root. Loading it here covers `next build`, `next dev` and `next start`, because
 * next.config is evaluated by all three. Variables already present in the process win, so a
 * deployment or a test harness can still override.
 */
loadEnv({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

const nextConfig: NextConfig = {
  reactStrictMode: true,

  // Next 16 no longer lints during `next build` and removed the `eslint` option; `pnpm lint`
  // runs ESLint over the whole monorepo with one config, and CI gates on it.
  output: 'standalone',
  // Workspace packages ship TypeScript source, so Next must compile them.
  transpilePackages: ['@chatninja/shared', '@chatninja/db', '@chatninja/core', '@chatninja/llm'],
  // Native / CJS deps must stay out of the bundler.
  headers: () => Promise.resolve(securityHeaders()),
  serverExternalPackages: [
    'mongoose',
    'bullmq',
    'ioredis',
    '@node-rs/argon2',
    '@aws-sdk/client-s3',
  ],
};

export default nextConfig;
