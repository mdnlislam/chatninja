/**
 * Audit writing. CLAUDE.md: "Audit every state change to `auditLog`."
 *
 * Shipped in E1 because it is cross-cutting: retrofitting audit calls later would touch
 * every route added by every epic in between.
 *
 * `before`/`after` are free-form, which makes them the one place a secret could re-enter the
 * database in plaintext. Everything written here passes through the shared redactor first,
 * and audit.test.ts asserts the S1 canary never lands in an audit row.
 */
import { AuditLog, getTenantContext, requireAccountId } from '@chatninja/db';
import { redactDeep } from '@chatninja/shared';
import { Types } from 'mongoose';

export type ActorType = 'user' | 'system' | 'api' | 'mcp';

export interface AuditEntry {
  entity: string;
  entityId: string;
  action: string;
  before?: unknown;
  after?: unknown;
  actor?: { type: ActorType; id?: string };
  requestId?: string;
}

/** Fields never written to an audit row, whatever a caller passes. */
const NEVER_AUDIT = new Set([
  'encryptedSecret',
  'wrapped',
  'passwordHash',
  'mfaSecret',
  'csrfSecret',
  'tokenHash',
  'apiKey',
  'secret',
  'token',
  'password',
]);

function scrub(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return value.map(scrub);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      out[key] = NEVER_AUDIT.has(key) ? '[redacted]' : scrub(inner);
    }
    return redactDeep(out);
  }
  return redactDeep(value);
}

/**
 * Writes one audit row for a state change. The actor defaults to the current tenant
 * context, so a route handler normally passes only what changed.
 */
export async function audit(entry: AuditEntry): Promise<void> {
  const context = getTenantContext();
  const accountId = entry.actor?.type === 'system' ? context?.accountId : requireAccountId('audit');
  if (!accountId)
    throw new Error('audit() needs an accountId: pass a tenant context or an explicit one');

  const actor = entry.actor ?? {
    type: context?.userId ? ('user' as const) : ('system' as const),
    ...(context?.userId === undefined ? {} : { id: context.userId }),
  };

  await AuditLog.create([
    {
      accountId: new Types.ObjectId(accountId),
      actor,
      entity: entry.entity,
      entityId: entry.entityId,
      action: entry.action,
      before: scrub(entry.before),
      after: scrub(entry.after),
      requestId: entry.requestId ?? context?.requestId ?? null,
      at: new Date(),
    },
  ]);
}
