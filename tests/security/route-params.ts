/**
 * Resolvers for dynamic route segments, mapping each to a value belonging to ACCOUNT B.
 *
 * The S2 suite fails loudly on an unmapped segment rather than skipping the route. That is
 * the forcing function that keeps the gate honest as E2 through E20 add routes: a new
 * `[sourceId]` route cannot be merged without deciding what a cross-tenant probe of it
 * looks like. Enumeration is never a hand-maintained list of paths.
 */
import type { SeededTenant } from '../fixtures/seedTwoTenants.js';

export type ParamResolver = (foreign: SeededTenant) => string;

export const PARAM_RESOLVERS: Record<string, ParamResolver> = {
  id: (foreign) => foreign.botId,
  botId: (foreign) => foreign.botId,
  keyId: (foreign) => foreign.providerKeyId,
  sourceId: (foreign) => foreign.sourceId,
  accountId: (foreign) => foreign.accountId,
  memberId: (foreign) => foreign.agentId,
  userId: (foreign) => foreign.agentId,
  /*
   * `/widget/v1/[file]` serves built JavaScript. There is no tenant-owned value to probe
   * it with, so the foreign "id" is a filename — the route's own allow-list is what makes
   * it safe, and the suite still asserts it never returns another account's anything.
   */
  file: () => 'cn.js',
  conversationId: (foreign) => foreign.conversationId,
  leadId: (foreign) => foreign.leadId,
};

/**
 * `/api/v1/keys/[id]` and `/api/v1/bots/[id]` share the segment name `id` but need
 * different foreign ids, so the path disambiguates where it matters.
 */
export const PATH_SPECIFIC_RESOLVERS: { match: RegExp; segment: string; resolve: ParamResolver }[] =
  [
    { match: /^\/api\/v1\/keys\//, segment: 'id', resolve: (foreign) => foreign.providerKeyId },
    { match: /^\/api\/v1\/bots\//, segment: 'id', resolve: (foreign) => foreign.botId },
  ];

/**
 * A body that PASSES each route's Zod schema.
 *
 * Without this the fuzz sends `{name:'hijack'}` everywhere, and any route with a stricter
 * schema answers 400 before the handler runs — so the cross-tenant probe never reaches the
 * code it is meant to test, and the suite passes for the wrong reason. The S2 spec asserts
 * that no probe was rejected as `validation_failed`, which is what keeps this map honest as
 * routes gain fields.
 *
 * Matched longest-pattern-first, so `/bots/[id]/sources/[sourceId]` wins over `/bots/[id]`.
 */
export const PROBE_BODIES: { match: RegExp; body: Record<string, unknown> }[] = [
  {
    match: /^\/api\/v1\/bots\/\[id\]\/sources$/,
    body: { type: 'url', url: 'https://hijack.example/page', render: false },
  },
  {
    match: /^\/api\/v1\/bots\/\[id\]\/sources\/\[sourceId\]\/resync$/,
    body: {},
  },
  {
    match: /^\/api\/v1\/bots\/\[id\]\/conversations\/\[conversationId\]\/messages$/,
    body: { content: 'hijack', clientMsgId: 'hijack-1' },
  },
  {
    match: /^\/api\/v1\/bots\/\[id\]\/conversations\/\[conversationId\]$/,
    body: { state: 'closed' },
  },
  { match: /^\/api\/v1\/keys$/, body: { provider: 'openai', secret: 'sk-hijack', label: 'h' } },
  {
    match: /^\/api\/v1\/members$/,
    body: { email: 'hijack@example.test', role: 'agent' },
  },
  { match: /^\/api\/v1\/accounts\/switch$/, body: { accountId: '0'.repeat(24) } },
  { match: /^\/api\/v1\/members\/\[memberId\]$/, body: { role: 'admin' } },
];

const DEFAULT_PROBE_BODY = { name: 'hijack' };

export function probeBody(pathname: string): Record<string, unknown> {
  return (
    [...PROBE_BODIES]
      .sort((a, b) => b.match.source.length - a.match.source.length)
      .find((entry) => entry.match.test(pathname))?.body ?? DEFAULT_PROBE_BODY
  );
}

export function resolveParam(pathname: string, segment: string, foreign: SeededTenant): string {
  const specific = PATH_SPECIFIC_RESOLVERS.find(
    (r) => r.segment === segment && r.match.test(pathname),
  );
  if (specific) return specific.resolve(foreign);

  const generic = PARAM_RESOLVERS[segment];
  if (!generic) {
    throw new Error(
      `No param resolver for "[${segment}]" (used by ${pathname}).\n` +
        `Add one to tests/security/route-params.ts so the S2 gate probes this route with a ` +
        `value belonging to another account. Skipping it is not an option.`,
    );
  }
  return generic(foreign);
}
