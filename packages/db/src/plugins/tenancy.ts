/**
 * Row-level tenant isolation.
 *
 * docs/16-security-abuse-privacy.md § Tenancy and CLAUDE.md product rule 5:
 * "Every collection has `accountId`; every query filters by it. Cross-tenant reads
 * are a Sev-1 bug."
 *
 * The plugin is registered globally in ../connect.ts *before any model compiles*, so
 * a model cannot opt in by accident or forget to. It is **fail-closed**: a query on a
 * tenant-scoped model with no tenant context throws rather than running unfiltered.
 * That converts the one dangerous AsyncLocalStorage failure mode — a lost store —
 * from a silent cross-tenant read into a loud, testable crash.
 *
 * What it cannot cover, and how that is handled instead:
 *   - $lookup / $unionWith reach into another collection with no middleware → forbidden.
 *   - estimatedDocumentCount reads collection metadata → throws; use countDocuments.
 *   - the raw driver (Model.db.collection(...)) bypasses Mongoose entirely → blocked
 *     by an ESLint no-restricted-syntax rule and a grep test, allowed only in
 *     migrations and seeds.
 */
import {
  Model,
  Types,
  type Aggregate,
  type PipelineStage,
  type Query,
  type Schema,
} from 'mongoose';

import {
  CrossTenantQueryError,
  getTenantContext,
  requireAccountId,
  TenancyContextMissingError,
} from '../context';

/**
 * Every read/write query hook, listed explicitly rather than matched by regex so a
 * reviewer can see the whole surface at once and a new Mongoose op cannot slip in
 * unnoticed. `findById*` funnels into `findOne*`, and `populate` resolves through the
 * referenced model's own middleware (asserted by test, not assumed).
 */
export const SCOPED_QUERY_OPS = [
  'count',
  'countDocuments',
  'distinct',
  'find',
  'findOne',
  'findOneAndDelete',
  'findOneAndReplace',
  'findOneAndUpdate',
  'replaceOne',
  'update',
  'updateOne',
  'updateMany',
  'deleteOne',
  'deleteMany',
] as const;

/** Aggregation stages that escape the `$match` this plugin prepends. */
export const FORBIDDEN_AGGREGATION_STAGES = [
  '$lookup',
  '$unionWith',
  '$graphLookup',
  '$out',
  '$merge',
] as const;

export interface TenancyQueryOptions {
  /**
   * Waives scoping for one query. Honoured **only** inside runAsSystem(); in a request
   * context it throws, so it cannot be used to widen a user's reach.
   */
  skipTenancy?: boolean;
}

const asId = (value: unknown): string =>
  value instanceof Types.ObjectId ? value.toHexString() : String(value);

/** True when this query may run unscoped: explicitly waived, inside a system context. */
function scopeWaived(options: Record<string, unknown>, detail: string): boolean {
  if (options['skipTenancy'] !== true) return false;
  const context = getTenantContext();
  if (context?.system !== true) {
    throw new TenancyContextMissingError(
      `${detail} (skipTenancy is only honoured inside runAsSystem(reason))`,
    );
  }
  return true;
}

/** True for a query-operator expression such as `{ $in: [...] }` or `{ $exists: true }`. */
function isOperatorExpression(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !(value instanceof Types.ObjectId) &&
    !Array.isArray(value) &&
    Object.keys(value).some((key) => key.startsWith('$'))
  );
}

function guardFilterAccountId(filterValue: unknown, accountId: string, detail: string): void {
  if (filterValue === undefined || filterValue === null) return;
  // An explicit, matching accountId is fine and common (callers pass whole documents back).
  if (asId(filterValue) === accountId) return;
  // An operator expression is not a competing id; applyQueryScope ANDs the scope alongside
  // it, so `{ accountId: { $exists: true } }` narrows to this tenant rather than throwing.
  if (isOperatorExpression(filterValue)) return;
  throw new CrossTenantQueryError(accountId, asId(filterValue), detail);
}

/**
 * Rejects an update that tries to move a document into another account.
 *
 * The filter is already scoped, so every case below operates on a row the caller owns — the
 * attack is not reading another tenant's data but *pushing* a row into their account, where it
 * becomes visible to them on the next request. A planted bot config or webhook URL in someone
 * else's account is a cross-tenant write, so these are Sev-1, not hygiene.
 */
function guardUpdatePayload(update: unknown, accountId: string, detail: string): void {
  if (!update || typeof update !== 'object') return;

  /*
   * An aggregation-pipeline update is an ARRAY, and every check below keys off object
   * properties — so `updateOne(filter, [{ $set: { accountId: victim } }])` passed through
   * untouched. Pipeline updates have no use in this codebase, so they are refused outright
   * rather than parsed stage by stage ($set, $replaceWith, $replaceRoot and $addFields can
   * each reassign the field, and a partial parser would be a false sense of safety).
   */
  if (Array.isArray(update)) {
    throw new CrossTenantQueryError(
      accountId,
      'pipeline',
      `${detail} (aggregation-pipeline updates are not permitted on a tenant-scoped model: ` +
        `they can reassign accountId in a form this guard cannot inspect)`,
    );
  }

  const payload = update as Record<string, unknown>;

  for (const key of ['$set', '$setOnInsert'] as const) {
    const section = payload[key];
    if (section && typeof section === 'object' && 'accountId' in section) {
      guardFilterAccountId((section as Record<string, unknown>)['accountId'], accountId, detail);
    }
  }
  if ('accountId' in payload) {
    guardFilterAccountId(payload['accountId'], accountId, detail);
  }

  const unset = payload['$unset'];
  if (unset && typeof unset === 'object' && 'accountId' in unset) {
    throw new CrossTenantQueryError(accountId, 'removed', `${detail} (accountId cannot be unset)`);
  }

  /*
   * $rename must be checked in BOTH directions. Renaming accountId away orphans the row;
   * renaming an ordinary field ONTO accountId moves the row to whatever that field holds:
   *     updateOne({_id}, { $set:    { tmp: victimId } })       // tmp is not inspected
   *     updateOne({_id}, { $rename: { tmp: 'accountId' } })    // ...and now it is the tenant
   */
  const rename = payload['$rename'];
  if (rename && typeof rename === 'object') {
    const entries = Object.entries(rename as Record<string, unknown>);
    if (entries.some(([from]) => from === 'accountId')) {
      throw new CrossTenantQueryError(
        accountId,
        'removed',
        `${detail} (accountId cannot be renamed away)`,
      );
    }
    if (entries.some(([, to]) => to === 'accountId')) {
      throw new CrossTenantQueryError(
        accountId,
        'renamed',
        `${detail} (no field may be renamed onto accountId)`,
      );
    }
  }
}

/**
 * A replacement document REPLACES the row wholesale, so it never passes through
 * guardUpdatePayload — that function only understands update operators. An omitted accountId
 * orphans the row where no scoped query can reach it; a foreign one moves it to another
 * tenant. Both are prevented by validating and then stamping.
 */
function guardReplacement(
  replacement: unknown,
  accountId: string,
  detail: string,
): Record<string, unknown> {
  const document = (replacement ?? {}) as Record<string, unknown>;
  if (document['accountId'] !== undefined && document['accountId'] !== null) {
    guardFilterAccountId(document['accountId'], accountId, detail);
  }
  return { ...document, accountId: new Types.ObjectId(accountId) };
}

/**
 * Walks a pipeline recursively, because a forbidden stage can hide inside a sub-pipeline.
 *
 * `$facet` values are arrays of stages, and `$lookup`/`$unionWith` take a `pipeline` of their
 * own. A check that only inspected top-level stages would pass this straight through:
 *
 *     Bot.aggregate([{ $facet: { all: [{ $lookup: { from: 'messages', ... } }] } }])
 *
 * The outer stream is still scoped by the `$match` this plugin prepends, but the `$lookup`
 * reads the foreign collection without passing through any plugin at all — every tenant's
 * rows. Found by an adversarial review; see DECISIONS-LOG.md.
 */
function assertNoForbiddenStages(
  pipeline: Record<string, unknown>[],
  modelName: string,
  depth = 0,
): void {
  if (depth > 10) throw new Error(`Aggregation pipeline nested too deeply on ${modelName}`);

  for (const stage of pipeline) {
    for (const forbidden of FORBIDDEN_AGGREGATION_STAGES) {
      if (forbidden in stage) {
        throw new Error(
          `${forbidden} is not permitted on the tenant-scoped model ${modelName}: it reads ` +
            `another collection without passing through this plugin. Fetch the ids with a ` +
            `scoped query and join in application code.`,
        );
      }
    }

    // $facet: { name: [ ...stages ] }
    const facet = stage['$facet'];
    if (facet && typeof facet === 'object') {
      for (const sub of Object.values(facet)) {
        if (Array.isArray(sub)) {
          assertNoForbiddenStages(sub as Record<string, unknown>[], modelName, depth + 1);
        }
      }
    }

    // $lookup / $unionWith carry a `pipeline` of their own.
    for (const key of ['$lookup', '$unionWith'] as const) {
      const value = stage[key];
      if (
        value &&
        typeof value === 'object' &&
        Array.isArray((value as { pipeline?: unknown }).pipeline)
      ) {
        assertNoForbiddenStages(
          (value as { pipeline: Record<string, unknown>[] }).pipeline,
          modelName,
          depth + 1,
        );
      }
    }
  }
}

export function tenancyPlugin(schema: Schema): void {
  // Exemption is declared on the schema, never matched by model name here, so a typo
  // cannot create one. models.meta.test.ts diffs the declared set against the
  // reviewed allow-list in ./tenancy.allowlist.ts.
  if ((schema.options as { tenancy?: boolean }).tenancy === false) return;

  if (!schema.path('accountId')) {
    throw new Error(
      'A tenant-scoped schema must declare an `accountId` path. Add it, or declare the ' +
        'schema exempt with `new Schema({...}, { tenancy: false })` and add the model to ' +
        'TENANCY_EXEMPT_MODELS in packages/db/src/plugins/tenancy.allowlist.ts.',
    );
  }

  // Registered one op at a time: Mongoose 9's `pre()` overloads take a single op or a
  // RegExp, and an explicit list beats a regex that could quietly match a future op.
  for (const op of SCOPED_QUERY_OPS) {
    // The `as 'find'` cast only satisfies the overload resolver — Mongoose cannot pick an
    // overload from a union of op names. Every op in SCOPED_QUERY_OPS is a query hook with
    // the same `this: Query` shape at runtime.
    schema.pre(op as 'find', function (this: Query<unknown, unknown>) {
      applyQueryScope(this);
    });
  }

  function applyQueryScope(query: Query<unknown, unknown>): void {
    const self = query as Query<unknown, unknown> & { op?: string };
    const detail = `${query.model.modelName}.${self.op ?? 'query'}`;
    if (scopeWaived(query.getOptions(), detail)) return;

    const accountId = requireAccountId(detail);
    guardFilterAccountId(query.getFilter()['accountId'], accountId, detail);

    /*
     * `replaceOne` and `findOneAndReplace` carry a whole replacement document rather than
     * update operators, and Mongoose surfaces it through getUpdate() just the same. It has to
     * be stamped, not merely validated: a replacement that omits accountId produces a row no
     * scoped query can ever see again.
     */
    if (self.op === 'replaceOne' || self.op === 'findOneAndReplace') {
      query.setUpdate(guardReplacement(query.getUpdate(), accountId, detail));
    } else {
      guardUpdatePayload(query.getUpdate(), accountId, detail);
    }

    /*
     * AND the scope in rather than overwriting the path. `where()` on a path that already
     * carries a condition would replace it, which is safe but silently drops what the
     * caller asked for; $and keeps both, so a filter that contradicts the scope yields the
     * empty set instead of quietly becoming a different query.
     */
    const existingAccountFilter: unknown = query.getFilter()['accountId'];
    if (isOperatorExpression(existingAccountFilter)) {
      const filter = query.getFilter();
      const rest = { ...filter };
      delete rest['accountId'];
      query.setQuery({
        ...rest,
        $and: [
          ...((filter['$and'] as Record<string, unknown>[] | undefined) ?? []),
          { accountId: existingAccountFilter },
          { accountId: new Types.ObjectId(accountId) },
        ],
      });
    } else {
      query.where({ accountId: new Types.ObjectId(accountId) });
    }

    // An upsert creates a document, so the new document needs the scope stamped too.
    if (query.getOptions()['upsert'] === true) {
      const update = (query.getUpdate() ?? {}) as Record<string, unknown>;
      query.setUpdate({
        ...update,
        $setOnInsert: {
          ...((update['$setOnInsert'] as object) ?? {}),
          accountId: new Types.ObjectId(accountId),
        },
      });
    }
  }

  schema.pre('aggregate', function (this: Aggregate<unknown[]>) {
    const detail = `${this.model().modelName}.aggregate`;
    const pipeline = this.pipeline() as unknown as Record<string, unknown>[];
    assertNoForbiddenStages(pipeline, this.model().modelName);

    const first = pipeline[0];
    if (first && ('$geoNear' in first || '$changeStream' in first)) {
      throw new Error(
        `${Object.keys(first)[0]} must be the first pipeline stage, which leaves no room for the ` +
          `tenant $match. Not supported on tenant-scoped models in E1.`,
      );
    }

    if (scopeWaived(this.options, detail)) return;
    const accountId = requireAccountId(detail);
    (pipeline as unknown as PipelineStage[]).unshift({
      $match: { accountId: new Types.ObjectId(accountId) },
    });
  });

  /**
   * Stamping happens on `validate`, not `save`: Mongoose registers its own validation as
   * the first `pre('save')` hook, so a hook added here runs *after* it and `accountId`
   * would already have failed `required`.
   *
   * Async hooks, not next-callback hooks: a thrown error propagates as a rejection, which
   * is both simpler and impossible to forget to forward.
   */
  schema.pre('validate', async function () {
    const doc = this as unknown as { accountId?: unknown; constructor: { modelName?: string } };
    const detail = `${doc.constructor.modelName ?? 'document'}.validate`;
    const context = getTenantContext();

    if (context?.system === true) {
      // Seeds, migrations and reconciliation set accountId themselves.
      if (!doc.accountId) {
        throw new TenancyContextMissingError(
          `${detail} in a system context without an explicit accountId`,
        );
      }
      return;
    }

    const accountId = requireAccountId(detail);
    if (doc.accountId === undefined || doc.accountId === null) {
      doc.accountId = new Types.ObjectId(accountId);
    } else {
      guardFilterAccountId(doc.accountId, accountId, detail);
    }
  });

  // A second, cheap check at save time: `validate` can be skipped with
  // `{ validateBeforeSave: false }`, and an unscoped write must never get through.
  schema.pre('save', async function () {
    const doc = this as unknown as { accountId?: unknown; constructor: { modelName?: string } };
    const detail = `${doc.constructor.modelName ?? 'document'}.save`;

    /*
     * `validate` can be skipped with `save({ validateBeforeSave: false })`, so this hook
     * repeats the check rather than deferring to it — including on the system path, which
     * previously returned immediately and left a system-context save completely unguarded.
     */
    if (getTenantContext()?.system === true) {
      if (!doc.accountId) {
        throw new TenancyContextMissingError(
          `${detail} in a system context without an explicit accountId`,
        );
      }
      return;
    }

    const accountId = requireAccountId(detail);
    if (!doc.accountId) doc.accountId = new Types.ObjectId(accountId);
    else guardFilterAccountId(doc.accountId, accountId, detail);
  });

  schema.pre('insertMany', async function (this: Model<unknown>, docs: unknown) {
    const detail = `${this.modelName}.insertMany`;
    const context = getTenantContext();
    const list = Array.isArray(docs) ? (docs as Record<string, unknown>[]) : [];

    if (context?.system === true) {
      for (const doc of list) {
        if (!doc['accountId']) {
          throw new TenancyContextMissingError(
            `${detail} in a system context without an explicit accountId`,
          );
        }
      }
      return;
    }

    const accountId = requireAccountId(detail);
    for (const doc of list) {
      if (doc['accountId'] === undefined || doc['accountId'] === null) {
        doc['accountId'] = new Types.ObjectId(accountId);
      } else {
        guardFilterAccountId(doc['accountId'], accountId, detail);
      }
    }
  });

  /**
   * bulkWrite is a static, and its ops are a nested structure Mongoose middleware does
   * not rewrite for us, so it is overridden rather than hooked. Every op form is walked:
   * miss one and that form becomes an unscoped write.
   */
  schema.statics['bulkWrite'] = async function (
    this: Model<unknown>,
    ops: Record<string, Record<string, unknown>>[],
    options?: Record<string, unknown>,
  ) {
    const detail = `${this.modelName}.bulkWrite`;
    if (!scopeWaived(options ?? {}, detail)) {
      const accountId = requireAccountId(detail);
      const scope = new Types.ObjectId(accountId);

      for (const op of ops) {
        const [name, body] = Object.entries(op)[0] ?? [];
        if (!name || !body) continue;

        switch (name) {
          case 'insertOne': {
            const document = body['document'] as Record<string, unknown> | undefined;
            if (!document) throw new Error(`${detail}: insertOne without a document`);
            if (document['accountId'] == null) document['accountId'] = scope;
            else guardFilterAccountId(document['accountId'], accountId, detail);
            break;
          }
          case 'updateOne':
          case 'updateMany':
          case 'replaceOne':
          case 'deleteOne':
          case 'deleteMany': {
            const filter = (body['filter'] ?? {}) as Record<string, unknown>;
            guardFilterAccountId(filter['accountId'], accountId, detail);
            body['filter'] = { ...filter, accountId: scope };

            /*
             * replaceOne carries `replacement`, not `update`, and it does so whether or not
             * upsert is set. Guarding only the upsert path left the ordinary case open: the
             * filter is scoped to a row the caller owns, and the replacement then moves that
             * row into another tenant, where it becomes visible on their next request.
             */
            if (name === 'replaceOne') {
              body['replacement'] = guardReplacement(body['replacement'], accountId, detail);
              break;
            }

            guardUpdatePayload(body['update'], accountId, detail);

            if (body['upsert'] === true) {
              {
                const update = (body['update'] ?? {}) as Record<string, unknown>;
                const setOnInsert = (update['$setOnInsert'] ?? {}) as Record<string, unknown>;
                update['$setOnInsert'] = { ...setOnInsert, accountId: scope };
                body['update'] = update;
              }
            }
            break;
          }
          default:
            throw new Error(
              `${detail}: unrecognised bulkWrite op "${name}". Add explicit scoping for it in ` +
                `packages/db/src/plugins/tenancy.ts before using it.`,
            );
        }
      }
    }
    return Model.bulkWrite.call(this, ops as never, options);
  };

  /** Reads collection metadata, so it can never be tenant-filtered. */
  schema.statics['estimatedDocumentCount'] = function (this: Model<unknown>) {
    throw new Error(
      `${this.modelName}.estimatedDocumentCount() counts the whole collection across every ` +
        `tenant and cannot be filtered. Use countDocuments().`,
    );
  };

  /** Change streams are scoped by the consumer; E9 owns that (docs/12). */
  schema.statics['watch'] = function (this: Model<unknown>, ...args: unknown[]) {
    const context = getTenantContext();
    if (context?.system !== true) {
      throw new TenancyContextMissingError(
        `${this.modelName}.watch() — a change stream spans tenants, so it must run inside ` +
          `runAsSystem(reason) and filter by accountId itself`,
      );
    }
    return Model.watch.call(this, ...(args as Parameters<typeof Model.watch>));
  };
}
