/**
 * Compile-once model registry. Next's dev server re-evaluates modules on HMR and Vitest
 * re-imports them per test file; compiling the same model twice throws
 * `OverwriteModelError`, so reuse whatever is already on the connection.
 *
 * Importing ../connect.js here (for its side effect) is what guarantees the tenancy
 * plugin is registered before any model in this directory compiles.
 */
import type { Model, Schema } from 'mongoose';

import { mongoose } from '../connect';

/**
 * `TDoc` is passed explicitly by each model file (from its own `InferSchemaType`), because
 * both `mongoose.models[name]` and `mongoose.model(name, schema)` are typed as
 * `Model<any>` — there is no inference path from a `Schema` back to its document type.
 */
export function defineModel<TDoc>(name: string, schema: Schema): Model<TDoc> {
  const existing = mongoose.models[name] as unknown as Model<TDoc> | undefined;
  return existing ?? (mongoose.model(name, schema) as unknown as Model<TDoc>);
}
