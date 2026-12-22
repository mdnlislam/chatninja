/**
 * docs/03-architecture-deploy.md § Migrations · docs/18-testing-qa.md § Release checks
 * ("migrations reversible"). Wave 2 of the E1 test order.
 *
 * Reversibility is a documented release check that nothing else verifies, so it is
 * asserted here and again in CI as migrate → down-to-zero → migrate.
 */
import { readdirSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { mongoose } from '../connect';

import { migrateDownAll, migrateUp, MIGRATIONS_DIR } from './run';

const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.ts'));

describe('migration files', () => {
  it('follow the timestamped naming convention', () => {
    for (const file of files) {
      expect(file, `${file} must be <14-digit UTC timestamp>-<kebab-slug>.ts`).toMatch(
        /^\d{14}-[a-z0-9-]+\.ts$/,
      );
    }
  });

  it('have unique, ordered timestamps', () => {
    const stamps = files.map((f) => f.slice(0, 14));
    expect(new Set(stamps).size).toBe(stamps.length);
    expect([...stamps]).toEqual([...stamps].sort());
  });

  it('every migration exports both up and down', async () => {
    for (const file of files) {
      const mod = (await import(`${MIGRATIONS_DIR}/${file}`)) as Record<string, unknown>;
      expect(typeof mod['up'], `${file} must export up()`).toBe('function');
      expect(typeof mod['down'], `${file} must export down()`).toBe('function');
    }
  });
});

describe('migration execution', () => {
  it('applies cleanly from zero and is idempotent on a second run', async () => {
    await migrateDownAll();
    const applied = await migrateUp();
    expect(applied).toHaveLength(files.length);

    // A second `up` has nothing to do — that is what makes a redeploy safe.
    expect(await migrateUp()).toEqual([]);
  });

  it('records exactly one changelog row per migration', async () => {
    await migrateUp();
    const rows = await mongoose.connection.db!.collection('migrationChangelog').find({}).toArray();
    expect(rows).toHaveLength(files.length);
    expect(new Set(rows.map((r) => r['fileName'] as string))).toEqual(new Set(files));
  });

  it('rolls all the way back and forward again', async () => {
    await migrateDownAll();
    const changelog = mongoose.connection.db!.collection('migrationChangelog');
    expect(await changelog.countDocuments({})).toBe(0);

    // Rolling back twice must not throw: every `down` tolerates a missing
    // namespace (26) or index (27).
    await migrateDownAll();

    const reapplied = await migrateUp();
    expect(reapplied).toHaveLength(files.length);
  });

  it('creates the partial unique index that guarantees one active DEK per account', async () => {
    await migrateUp();
    const indexes = await mongoose.connection.db!.collection('dataKeys').indexes();
    const partial = indexes.find((i) => i.name === 'accountId_active_uniq');
    expect(partial).toBeDefined();
    expect(partial!.unique).toBe(true);
    expect(partial!.partialFilterExpression).toEqual({ status: 'active' });
  });

  it('creates the TTL indexes docs/04 requires', async () => {
    await migrateUp();
    const db = mongoose.connection.db!;
    const ttl = async (collection: string, name: string) =>
      (await db.collection(collection).indexes()).find((i) => i.name === name);

    expect((await ttl('sessions', 'expiresAt_ttl'))?.expireAfterSeconds).toBe(0);
    expect((await ttl('loginTokens', 'expiresAt_ttl'))?.expireAfterSeconds).toBe(0);
    // docs/04 § auditLog: TTL 2 years.
    expect((await ttl('auditLog', 'at_ttl_2y'))?.expireAfterSeconds).toBe(63_072_000);
  });
});
