/**
 * The single connection entry point. Importing any model goes through here, which is
 * what guarantees the tenancy plugin is registered before the first model compiles.
 */
import { env, logger } from '@chatninja/shared';
import mongoose from 'mongoose';

import { tenancyPlugin } from './plugins/tenancy';

/**
 * Indexes are created by migrations only (docs/03 § Migrations: "Index creation in
 * migrations, not at model load in prod"). This is set unconditionally rather than
 * `NODE_ENV === 'production'` on purpose: if dev auto-created indexes, dev and the
 * migration set would diverge silently, and the drift test would only catch it in CI.
 */
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);
mongoose.set('strictQuery', true);
/**
 * `sanitizeFilter` is deliberately NOT enabled globally. It wraps any object-valued filter
 * in `$eq`, which breaks legitimate operator use (`{ _id: { $in: [...] } }`) throughout the
 * codebase. Query injection is prevented where it actually enters the system instead: every
 * request body, query string and path param is Zod-parsed before it reaches a model
 * (CLAUDE.md: "Zod for all input validation"), so a filter is never assembled from raw
 * user input. Use `.setOptions({ sanitizeFilter: true })` on the rare query that must
 * interpolate a caller-supplied value.
 */

let registered = false;

/** Idempotent: the global plugin must be registered exactly once, before any model. */
export function registerGlobalPlugins(): void {
  if (registered) return;
  mongoose.plugin(tenancyPlugin);
  registered = true;
}

registerGlobalPlugins();

type ConnectionState = 'disconnected' | 'connected' | 'connecting' | 'disconnecting';

/** `readyState` is a numeric enum; widening to number keeps comparisons type-safe. */
const readyState = (): number => mongoose.connection.readyState;

const STATES: Record<number, ConnectionState> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

let connecting: Promise<typeof mongoose> | undefined;

export async function connect(): Promise<typeof mongoose> {
  if (readyState() === 1) return mongoose;
  connecting ??= mongoose
    .connect(env().MONGODB_URI, {
      dbName: env().MONGODB_DB,
      autoIndex: false,
      autoCreate: false,
      // Fail fast rather than queue: a request should error, not hang, when Mongo is down.
      serverSelectionTimeoutMS: 10_000,
      maxPoolSize: 20,
    })
    .then((m) => {
      logger().info({ db: env().MONGODB_DB }, 'mongo connected');
      return m;
    })
    .catch((error: unknown) => {
      connecting = undefined;
      throw error;
    });
  return connecting;
}

export async function disconnect(): Promise<void> {
  connecting = undefined;
  if (readyState() === 0) return;
  await mongoose.disconnect();
}

export function connectionState(): ConnectionState {
  return STATES[readyState()] ?? 'disconnected';
}

export function isConnected(): boolean {
  return readyState() === 1;
}

export { mongoose };
