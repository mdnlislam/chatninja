/**
 * undici 8.0.3+ calls `worker_threads.markAsUncloneable`, which Node 20.20 does not
 * export (nodejs/undici#5024). jsdom loads undici at import time, so without this the
 * worker dies before it can crawl. Must be imported before jsdom or undici.
 */
import { createRequire } from 'node:module';

const workerThreads = createRequire(import.meta.url)('node:worker_threads') as {
  markAsUncloneable?: (value: unknown) => void;
};

if (typeof workerThreads.markAsUncloneable !== 'function') {
  workerThreads.markAsUncloneable = () => undefined;
}
