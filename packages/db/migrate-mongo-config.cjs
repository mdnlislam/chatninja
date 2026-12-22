/*
 * CommonJS by necessity: this package is `"type": "module"`, and migrate-mongo loads its
 * config with require(). The migrations themselves are ESM TypeScript, run through
 * `node --import tsx` (see the package scripts).
 */
const { config } = require('dotenv');
const { resolve } = require('node:path');

// The CLI runs from packages/db, so the repo-root .env is two levels up.
config({ path: resolve(__dirname, '../../.env'), quiet: true });

module.exports = {
  mongodb: {
    url: process.env.MONGODB_URI,
    databaseName: process.env.MONGODB_DB,
  },
  migrationsDir: 'migrations',
  changelogCollectionName: 'migrationChangelog',
  migrationFileExtension: '.ts',
  // Hashing would make an edited-but-already-applied migration a hard error. Migrations
  // are append-only here, enforced by review, and `useFileHash` breaks the TS loader path.
  useFileHash: false,
  moduleSystem: 'esm',
};
