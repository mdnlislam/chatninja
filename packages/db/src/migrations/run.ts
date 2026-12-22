/**
 * Programmatic access to the migration set, for tests and tooling.
 *
 * This deliberately shells out to the same `pnpm` scripts a developer and CI run, rather
 * than calling migrate-mongo's API in-process. Two reasons:
 *   1. It exercises the exact path that ships, loader and all — an in-process
 *      re-implementation would pass while the real command was broken.
 *   2. migrate-mongo resolves migration modules with a bare dynamic import, so inside
 *      Vitest (which transforms TypeScript itself) those imports reach Node unprocessed
 *      and fail on the first type annotation. The CLI runs under `node --import tsx`,
 *      which handles them.
 */
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { env } from '@chatninja/shared';

const execFileAsync = promisify(execFile);

const PACKAGE_DIR = fileURLToPath(new URL('../..', import.meta.url));
export const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations', import.meta.url));

async function runScript(script: string): Promise<string> {
  const { stdout, stderr } = await execFileAsync('pnpm', ['run', script], {
    cwd: PACKAGE_DIR,
    env: {
      ...process.env,
      // Explicit so a test can never migrate the development database.
      MONGODB_URI: env().MONGODB_URI,
      MONGODB_DB: env().MONGODB_DB,
    },
    maxBuffer: 10 * 1024 * 1024,
    // On Windows pnpm is a .cmd shim, which only a shell can start.
    shell: process.platform === 'win32',
  });
  return `${stdout}\n${stderr}`;
}

function parseFileNames(output: string, verb: 'UP' | 'DOWN'): string[] {
  return [...output.matchAll(new RegExp(`MIGRATED ${verb}: (\\S+)`, 'g'))].map((m) => m[1]!);
}

/** Applies every pending migration. Returns the file names applied. */
export async function migrateUp(): Promise<string[]> {
  return parseFileNames(await runScript('migrate:up'), 'UP');
}

/** Rolls back the most recent migration only — migrate-mongo has no `--to`. */
export async function migrateDown(): Promise<string[]> {
  return parseFileNames(await runScript('migrate:down'), 'DOWN');
}

/** Rolls everything back, one migration at a time. */
export async function migrateDownAll(): Promise<void> {
  for (let guard = 0; guard < 100; guard++) {
    if ((await migrateDown()).length === 0) return;
  }
  throw new Error('migrateDownAll did not converge after 100 steps');
}
