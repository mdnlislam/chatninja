/**
 * Vitest globalSetup for the integration and security projects.
 *
 * Fails loudly with the exact command to run when the data services are not up, rather
 * than letting every suite time out one by one.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { MongoClient } from 'mongodb';

import { applyTestEnv, TEST_DB_NAME } from './test-env.js';

const execFileAsync = promisify(execFile);

export default async function setup(): Promise<() => Promise<void>> {
  applyTestEnv();

  const uri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017/?replicaSet=rs0';
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });

  try {
    await client.connect();
  } catch (error) {
    throw new Error(
      // The address carries the password, and this message ends up in logs.
      `Cannot reach MongoDB at ${uri.replace(/\/\/[^@/]*@/, '//***@')}. Start the data services first:\n  pnpm dev:up`,
      { cause: error },
    );
  }

  const hello = await client.db('admin').command({ hello: 1 });
  // Any named replica set will do (Atlas names its own, e.g. `atlas-xxxx-shard-0`); what the
  // suites need is a writable primary, for transactions and change streams.
  if (typeof hello['setName'] !== 'string' || hello['isWritablePrimary'] !== true) {
    await client.close();
    throw new Error(
      'MongoDB is reachable but is not a writable primary of a replica set. ' +
        'Transactions and change streams require one. Run: pnpm dev:reset',
    );
  }

  // One clean slate per run; individual suites namespace their own fixtures.
  await client.db(TEST_DB_NAME).dropDatabase();
  await client.close();

  /*
   * Then apply every migration. Without this, a suite that depends on a unique index
   * passes for the wrong reason: the vault's "exactly one active DEK per account" test
   * initially reported six DEKs because `accountId_active_uniq` did not exist in the test
   * database. Index-backed invariants have to be tested against the real index set.
   */
  await execFileAsync('pnpm', ['--filter', '@chatninja/db', 'migrate:up'], {
    env: { ...process.env, MONGODB_DB: TEST_DB_NAME },
    maxBuffer: 10 * 1024 * 1024,
    // On Windows pnpm is a .cmd shim, which only a shell can start.
    shell: process.platform === 'win32',
  });

  return async () => {
    // Left in place deliberately: a failed run is easier to debug with the data present.
  };
}
