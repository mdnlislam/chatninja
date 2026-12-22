/**
 * Loads the monorepo's single root `.env`.
 *
 * The web app gets this for free: `next.config.ts` is evaluated by dev, build and start,
 * and loads it there. The worker has no equivalent hook, so without this it starts with no
 * MONGODB_URI, no REDIS_URL and no MASTER_KEY, and dies on the first `env()` call — which
 * is what `pnpm dev` did on a fresh checkout, leaving the web app running and every crawl,
 * parse and embed job silently queued forever.
 *
 * Variables already in the process win, so a container, a CI runner or a test harness that
 * sets them properly is unaffected — and in production, where there is no `.env` file at
 * all, this is a no-op.
 *
 * Imported for its side effect, before anything that reads `env()`.
 */
import { fileURLToPath } from 'node:url';

import { config as loadEnv } from 'dotenv';

loadEnv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });
