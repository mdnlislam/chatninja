/**
 * undici 8.0.3+ calls worker_threads.markAsUncloneable, missing on Node 20.20.
 * Must run before jsdom/undici load. Vitest setupFiles run in the worker that
 * imports the tests, which is the process that actually loads jsdom.
 */
import { createRequire } from 'node:module';

const workerThreads = createRequire(import.meta.url)('node:worker_threads') as {
  markAsUncloneable?: (value: unknown) => void;
};

if (typeof workerThreads.markAsUncloneable !== 'function') {
  workerThreads.markAsUncloneable = () => undefined;
}
