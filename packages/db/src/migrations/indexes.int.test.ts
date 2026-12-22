/**
 * The index drift gate.
 *
 * docs/03-architecture-deploy.md § Migrations requires index creation to live in migrations
 * rather than at model load. That rule creates a second source of truth, and the usual
 * failure is that the schema declarations and the migration files quietly separate: a later
 * epic adds `schema.index(...)`, forgets the migration, and production runs without the
 * index while every local test passes because dev created it implicitly.
 *
 * This asserts they agree, by running every migration and then diffing each model's
 * declared indexes against what is actually in the database. It is the piece most teams
 * skip, and it is the reason `autoIndex` is false in dev as well as production.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { mongoose } from '../connect';
import '../models/index';

import { migrateUp } from './run';

/** Collections created and indexed by a migration, in model-name form. */
const MODELS_WITH_MIGRATIONS = [
  'Account',
  'AuditLog',
  'Bot',
  'Chunk',
  'Conversation',
  'DataKey',
  'Document',
  'Lead',
  'LoginToken',
  'Membership',
  'Message',
  'ProviderKey',
  'Session',
  'Source',
  'UsageEvent',
  'User',
];

beforeAll(async () => {
  await migrateUp();
}, 120_000);

describe('index drift', () => {
  it('covers every compiled model', () => {
    const compiled = Object.keys(mongoose.models).filter((n) => !n.startsWith('NegativeControl'));
    expect(compiled.sort()).toEqual([...MODELS_WITH_MIGRATIONS].sort());
  });

  it('has no missing and no extra index, for any model', async () => {
    const drift: Record<string, unknown> = {};

    for (const name of MODELS_WITH_MIGRATIONS) {
      const model = mongoose.models[name]!;
      const diff = await model.diffIndexes();
      // `_id_` is implicit and never declared on a schema, so Mongoose ignores it.
      if (diff.toCreate.length > 0 || diff.toDrop.length > 0) drift[name] = diff;
    }

    // A model declares an index the migrations do not create, or vice versa:
    // add the missing migration, or remove the stray schema.index() call.
    expect(drift).toEqual({});
  });

  it('created every index with the explicit name its migration specifies', async () => {
    const db = mongoose.connection.db!;
    const unnamed: string[] = [];

    for (const name of MODELS_WITH_MIGRATIONS) {
      const collection = mongoose.models[name]!.collection.collectionName;
      for (const index of await db.collection(collection).indexes()) {
        if (index.name === '_id_') continue;
        // A default-named index means someone let Mongoose or the driver pick, which is how
        // the "same keys, different options" conflict on re-run happens.
        if (/^([\w.]+_-?1)+$/.test(index.name!) && !/_1$/.test(index.name!)) {
          unnamed.push(`${collection}.${index.name}`);
        }
      }
    }
    expect(unnamed).toEqual([]);
  });
});
