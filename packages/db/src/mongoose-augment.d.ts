/**
 * Type surface for the two options the tenancy plugin adds.
 *
 * - `tenancy: false` on a schema marks it exempt from row-level scoping. It is declared on
 *   the schema rather than matched by model name so a typo cannot create an exemption; see
 *   packages/db/src/plugins/tenancy.allowlist.ts.
 * - `skipTenancy: true` on a query waives scoping for that one call, and is honoured only
 *   inside runAsSystem(reason) — in a request context the plugin throws.
 */
import 'mongoose';

declare module 'mongoose' {
  interface SchemaOptions {
    tenancy?: boolean;
  }

  interface QueryOptions {
    skipTenancy?: boolean;
  }

  interface MongooseQueryOptions {
    skipTenancy?: boolean;
  }

  interface MongooseUpdateQueryOptions {
    skipTenancy?: boolean;
  }

  interface MongooseBulkWriteOptions {
    skipTenancy?: boolean;
  }

  interface AggregateOptions {
    skipTenancy?: boolean;
  }
}
