/**
 * Graceful shutdown.
 *
 * A worker that exits while a job is in flight leaves that job stalled until BullMQ's
 * stall timeout, which for the crawl queue in E3 means minutes of a visibly stuck source.
 * `worker.close()` waits for the active job, so the deploy sequence is: stop accepting,
 * drain, then exit.
 *
 * The hard-kill timer is the backstop for a handler that never returns. Compose must give
 * the container a longer `stop_grace_period` than SHUTDOWN_TIMEOUT_MS, or Docker will SIGKILL
 * mid-drain and defeat the whole arrangement.
 */
import { closeQueues } from '@chatninja/core';
import { disconnect } from '@chatninja/db';
import { env, logger } from '@chatninja/shared';
import type { Worker } from 'bullmq';

export interface ShutdownTargets {
  workers: Worker[];
  closeHealthServer?: () => Promise<void>;
  afterClose?: () => Promise<void>;
}

let shuttingDown = false;

export async function shutdown(
  targets: ShutdownTargets,
  signal: string,
  exitCode = 0,
): Promise<void> {
  // A second Ctrl-C must not start a parallel teardown and race the first.
  if (shuttingDown) {
    logger().warn({ signal }, 'shutdown already in progress; ignoring');
    return;
  }
  shuttingDown = true;

  const timeout = setTimeout(() => {
    logger().fatal({ signal }, 'graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, env().SHUTDOWN_TIMEOUT_MS);
  timeout.unref();

  logger().info({ signal, workers: targets.workers.length }, 'draining');

  try {
    // Stop pulling new jobs first, then wait for the in-flight ones.
    await Promise.all(targets.workers.map((worker) => worker.pause(false)));
    await Promise.all(targets.workers.map((worker) => worker.close()));
    await targets.closeHealthServer?.();
    await targets.afterClose?.();
    await closeQueues();
    await disconnect();
    logger().info({ signal }, 'shutdown complete');
  } catch (error) {
    logger().error({ err: error }, 'error during shutdown');
    exitCode = 1;
  } finally {
    clearTimeout(timeout);
  }

  process.exit(exitCode);
}

export function installSignalHandlers(targets: ShutdownTargets): void {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => void shutdown(targets, signal));
  }
  process.on('unhandledRejection', (reason) => {
    logger().fatal({ err: reason }, 'unhandled rejection');
    void shutdown(targets, 'unhandledRejection', 1);
  });
  process.on('uncaughtException', (error) => {
    logger().fatal({ err: error }, 'uncaught exception');
    void shutdown(targets, 'uncaughtException', 1);
  });
}

/** Test hook: the module-level guard would otherwise persist between cases. */
export function resetShutdownState(): void {
  shuttingDown = false;
}
