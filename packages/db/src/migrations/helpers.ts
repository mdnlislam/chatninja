/**
 * Migration helpers. Every migration in ../../migrations is ~10 lines because of these.
 *
 * docs/03-architecture-deploy.md § Migrations: "Every migration idempotent and reversible.
 * Index creation in migrations, not at model load in prod."
 *
 * Two rules the helpers enforce mechanically:
 *   1. Every index is created with an explicit name. `createIndex` is idempotent for an
 *      identical spec+name, and naming avoids the "same keys, different options" conflict
 *      that makes a re-run fail.
 *   2. Every `down` drops by name and tolerates NamespaceNotFound (26) and IndexNotFound
 *      (27), so rolling back twice is not an error.
 */
import type { CreateIndexesOptions, Db, IndexSpecification } from 'mongodb';

const NAMESPACE_NOT_FOUND = 26;
const INDEX_NOT_FOUND = 27;

export interface IndexDefinition {
  name: string;
  keys: IndexSpecification;
  options?: Omit<CreateIndexesOptions, 'name'>;
}

function isIgnorableCode(error: unknown, codes: number[]): boolean {
  const code = (error as { code?: number }).code;
  return code !== undefined && codes.includes(code);
}

/** Creates a collection unless it already exists. */
export async function ensureCollection(db: Db, name: string): Promise<void> {
  const existing = await db.listCollections({ name }, { nameOnly: true }).toArray();
  if (existing.length > 0) return;
  await db.createCollection(name);
}

export async function dropCollectionIfExists(db: Db, name: string): Promise<void> {
  try {
    await db.collection(name).drop();
  } catch (error) {
    if (!isIgnorableCode(error, [NAMESPACE_NOT_FOUND])) throw error;
  }
}

export async function ensureIndexes(
  db: Db,
  collection: string,
  indexes: IndexDefinition[],
): Promise<void> {
  await ensureCollection(db, collection);
  for (const index of indexes) {
    await db.collection(collection).createIndex(index.keys, { ...index.options, name: index.name });
  }
}

export async function dropIndexesByName(
  db: Db,
  collection: string,
  names: string[],
): Promise<void> {
  for (const name of names) {
    try {
      await db.collection(collection).dropIndex(name);
    } catch (error) {
      if (!isIgnorableCode(error, [NAMESPACE_NOT_FOUND, INDEX_NOT_FOUND])) throw error;
    }
  }
}

/** Convenience for the common `up`/`down` index pair. */
export function indexMigration(collection: string, indexes: IndexDefinition[]) {
  return {
    up: (db: Db) => ensureIndexes(db, collection, indexes),
    down: (db: Db) =>
      dropIndexesByName(
        db,
        collection,
        indexes.map((i) => i.name),
      ),
  };
}
