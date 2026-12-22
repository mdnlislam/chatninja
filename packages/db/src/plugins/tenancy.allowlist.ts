/**
 * The only models permitted to live outside tenant scoping.
 *
 * docs/16-security-abuse-privacy.md § Tenancy names `users` and `workspaces`. The
 * others are the auth and migration plumbing E1 adds (docs/04 gains `sessions`,
 * `loginTokens`; see DECISIONS-LOG.md), each keyed by an unguessable token rather
 * than by account.
 *
 * Exemption is *declared on the schema* as `{ tenancy: false }`, never matched by
 * name here — so a typo cannot silently create one. This list exists so
 * models.meta.test.ts can assert the declared set equals the reviewed set exactly.
 *
 * `workspaces` is listed before it exists (v1.3, docs/15) so E18 never has to edit
 * security code to ship the agency tier.
 */
export const TENANCY_EXEMPT_MODELS = ['User', 'Workspace', 'Session', 'LoginToken'] as const;

export type TenancyExemptModel = (typeof TENANCY_EXEMPT_MODELS)[number];

export function isExemptModelName(name: string): boolean {
  return (TENANCY_EXEMPT_MODELS as readonly string[]).includes(name);
}
