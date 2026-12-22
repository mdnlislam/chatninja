/**
 * Per-file setup for the integration and security projects: pin the environment before
 * any module reads it, then open and close one Mongoose connection per test file.
 */
import { afterAll, beforeAll } from 'vitest';

import { applyTestEnv } from './test-env.js';

applyTestEnv();

beforeAll(async () => {
  const { connect } = await import('@chatninja/db');
  await connect();
});

afterAll(async () => {
  // Redis too, not only Mongo: an open ioredis connection keeps the Vitest worker alive and
  // shows up as "something prevents Vite server from exiting" rather than as a failure.
  const [{ disconnect }, { closeQueues }] = await Promise.all([
    import('@chatninja/db'),
    import('@chatninja/core'),
  ]);
  await closeQueues().catch(() => undefined);
  await disconnect();
});
