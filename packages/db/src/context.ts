/**
 * Request- and job-scoped tenant context.
 *
 * docs/16-security-abuse-privacy.md § Tenancy: "Mongoose plugin injects `accountId`
 * filter into every query from request context." This module is that context.
 *
 * The store is pinned to a `globalThis` symbol on purpose. Next's dev bundler can
 * evaluate a module more than once (separate server/client graphs, HMR), and two
 * AsyncLocalStorage instances would mean a query running against an empty store —
 * which, before the fail-closed rule below, would have been an *unfiltered* read.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import type { Role } from '@chatninja/shared';

export interface TenantContext {
  /** Hex ObjectId of the account every query is scoped to. */
  accountId: string;
  userId?: string;
  role?: Role;
  requestId?: string;
  /**
   * Set by runAsSystem() for cron, migrations, reconciliation and seeds — work that
   * legitimately spans tenants. Only a system context may opt a query out of scoping.
   */
  system?: boolean;
  /** Why the scope was waived. Logged and audited; required by runAsSystem(). */
  systemReason?: string;
}

const STORE_KEY = Symbol.for('cn.tenantALS');

type GlobalWithStore = typeof globalThis & {
  [STORE_KEY]?: AsyncLocalStorage<TenantContext>;
};

const globalWithStore = globalThis as GlobalWithStore;
const store: AsyncLocalStorage<TenantContext> = (globalWithStore[STORE_KEY] ??=
  new AsyncLocalStorage<TenantContext>());

export class TenancyContextMissingError extends Error {
  constructor(detail: string) {
    super(
      `No tenant context for ${detail}. Every query on a tenant-scoped model must run inside ` +
        `runWithTenant() — in apps/web that is withApi() or a server loader, in apps/worker it is ` +
        `defineProcessor(). Cross-tenant work must declare itself with runAsSystem(reason).`,
    );
    this.name = 'TenancyContextMissingError';
  }
}

export class CrossTenantQueryError extends Error {
  constructor(expected: string, received: string, detail: string) {
    super(
      `Cross-tenant access blocked on ${detail}: context is account ${expected} but the ` +
        `operation targeted account ${received}.`,
    );
    this.name = 'CrossTenantQueryError';
  }
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as PromiseLike<unknown>).then === 'function'
  );
}

/**
 * A Mongoose `Query` is lazy: it does not contact the server until something calls
 * `.then()`. A caller that returns an un-awaited query would therefore have it execute
 * *after* `store.run()` returned — outside the scope, with no tenant context. Resolving a
 * thenable result here starts that execution inside the scope, so
 * `runWithTenant(ctx, () => Bot.find({}))` behaves the way it reads.
 *
 * The remaining escape hatch is work whose continuation the platform schedules later — a
 * `ReadableStream.pull` for E4's SSE endpoint, a `setTimeout`, `after()`. Those must
 * capture the accountId and re-enter `runWithTenant` themselves.
 */
function runInScope<T>(context: TenantContext, fn: () => T): T {
  /*
   * Frozen, and a copy rather than the caller's object. AsyncLocalStorage stores by reference
   * and getTenantContext() hands that reference out, so without this a single
   * `Object.assign(getTenantContext(), { accountId: req.params.accountId })` anywhere in the
   * codebase would be an IDOR on every collection at once — and it would read like ordinary
   * code. Isolation should not rest on nobody ever writing to this object.
   */
  return store.run(Object.freeze({ ...context }), () => {
    const result = fn();
    return (isThenable(result) ? Promise.resolve(result) : result) as T;
  });
}

export function runWithTenant<T>(context: TenantContext, fn: () => T): T {
  return runInScope(context, fn);
}

/**
 * Runs `fn` with tenant scoping waived. Use for migrations, seeds, the nightly purge,
 * Qdrant reconciliation and the DEK re-wrap job — never to service a request.
 * The reason is mandatory so every waiver is self-documenting at the call site.
 */
/**
 * Binds an async iterable to the CURRENT tenant context.
 *
 * An async generator's body does not run when you call it — it runs on the first `next()`,
 * which for a streamed response happens after the handler has returned and the scope has
 * gone. That is the same lazy-evaluation hazard as an un-awaited Query, and it is how E4's
 * SSE endpoint would lose its tenant context mid-stream.
 *
 * The context is captured synchronously at call time and re-entered for every step, so a
 * consumer may drain the stream whenever and wherever it likes.
 */
export function bindToTenant<T>(
  factory: () => AsyncIterable<T>,
  detail = 'stream',
): AsyncIterable<T> {
  const context = store.getStore();
  if (!context) throw new TenancyContextMissingError(detail);

  return {
    [Symbol.asyncIterator](): AsyncIterator<T> {
      const frozen = Object.freeze({ ...context });
      const iterator = store.run(frozen, () => factory()[Symbol.asyncIterator]());
      return {
        next: (...args) => store.run(frozen, () => iterator.next(...args)),
        return: iterator.return
          ? (value?: never) => store.run(context, () => iterator.return!(value))
          : undefined,
        throw: iterator.throw
          ? (error?: unknown) => store.run(context, () => iterator.throw!(error))
          : undefined,
      } as AsyncIterator<T>;
    },
  };
}

export function runAsSystem<T>(reason: string, fn: () => T): T {
  if (!reason.trim()) throw new Error('runAsSystem() requires a reason.');
  return runInScope({ accountId: '', system: true, systemReason: reason }, fn);
}

export function getTenantContext(): TenantContext | undefined {
  return store.getStore();
}

export function isSystemContext(): boolean {
  return store.getStore()?.system === true;
}

/** Throws TenancyContextMissingError when there is no usable accountId. */
export function requireAccountId(detail = 'this operation'): string {
  const context = store.getStore();
  if (!context?.accountId) throw new TenancyContextMissingError(detail);
  return context.accountId;
}
