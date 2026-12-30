/**
 * Boots a real `next start` for the security project.
 *
 * S1 and S2 run against an actual HTTP server rather than importing route handlers
 * in-process, because the whole point of both gates is the real request path: Edge
 * middleware, cookie parsing, Zod coercion of query strings, and response serialization.
 * An in-process call skips every one of those, and they are exactly where a leak hides.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { applyTestEnv, TEST_DB_NAME } from './test-env.js';

export const APP_PORT = Number(process.env['SECURITY_APP_PORT'] ?? 3100);
export const APP_URL = `http://127.0.0.1:${APP_PORT}`;

let child: ChildProcess | undefined;

async function waitForHealth(deadlineMs = 120_000): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  let lastError = 'no attempt made';

  while (Date.now() < deadline) {
    if (child?.exitCode != null) {
      throw new Error(`next start exited with code ${child.exitCode} before becoming healthy`);
    }
    try {
      const response = await fetch(`${APP_URL}/api/healthz`);
      if (response.ok) return;
      lastError = `status ${response.status}`;
    } catch (error) {
      lastError = (error as Error).message;
    }
    await sleep(500);
  }
  throw new Error(`App did not become healthy at ${APP_URL}: ${lastError}`);
}

/**
 * A `next start` orphaned by an interrupted run holds the port and makes every later run
 * fail with EADDRINUSE, which reads like a test failure but is not one. Reclaim it.
 */
async function reclaimPort(): Promise<void> {
  /*
   * Anything holding the port is reclaimed, healthy or not.
   *
   * The earlier version returned early unless the squatter answered a healthy /api/healthz,
   * which is exactly backwards: a half-dead `next start` from an interrupted run answers
   * nothing, kept the port, and made every later run fail with EADDRINUSE — which reads as
   * a test failure and is not one.
   */
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = promisify(execFile);
  const { stdout } = await run('lsof', ['-ti', `:${APP_PORT}`]).catch(() => ({ stdout: '' }));

  for (const pid of stdout.split('\n').filter(Boolean)) {
    try {
      process.kill(Number(pid), 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
  await sleep(500);
}

export default async function setup(): Promise<() => Promise<void>> {
  applyTestEnv();
  await reclaimPort();

  // Next's own entry file rather than `pnpm exec`: on Windows pnpm is a .cmd shim that spawn
  // cannot start, and going through a shell would leave the server running after the suite.
  child = spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', 'start', '-p', String(APP_PORT)],
    {
      cwd: fileURLToPath(new URL('../../apps/web', import.meta.url)),
      env: {
        ...process.env,
        // next start sets NODE_ENV=production itself; APP_ENV is what the env schema's
        // production guards consult, and this is a test deployment.
        NODE_ENV: 'production',
        APP_ENV: 'test',
        MONGODB_DB: TEST_DB_NAME,
        PORT: String(APP_PORT),
        APP_URL,
        API_URL: APP_URL,
        COOKIE_DOMAIN: '',
        EMAIL_PROVIDER: 'console',
        STORAGE_PROVIDER: 'local',
        // warn, not silent: a 500 from a route under test must be diagnosable.
        LOG_LEVEL: 'warn',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  // Kept on disk unconditionally: a 500 from a route under test is otherwise invisible,
  // and re-running to capture it is slow.
  const { createWriteStream, mkdirSync } = await import('node:fs');
  mkdirSync('test-results', { recursive: true });
  const logFile = createWriteStream('test-results/security-app-server.log', { flags: 'w' });

  const output: string[] = [];
  const capture = (chunk: Buffer) => {
    output.push(chunk.toString());
    logFile.write(chunk);
  };
  child.stdout?.on('data', capture);
  child.stderr?.on('data', capture);

  try {
    await waitForHealth();
  } catch (error) {
    child.kill('SIGKILL');
    throw new Error(`${(error as Error).message}\n\nServer output:\n${output.join('')}`, {
      cause: error,
    });
  }

  return async () => {
    child?.kill('SIGTERM');
    await sleep(500);
    if (child?.exitCode == null) child?.kill('SIGKILL');
  };
}
