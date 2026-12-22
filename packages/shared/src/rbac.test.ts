/**
 * docs/04-data-model.md § memberships · docs/16-security-abuse-privacy.md § Tenancy
 * The exhaustiveness assertion is what prevents an accidental default-allow.
 */
import { describe, expect, it } from 'vitest';

import {
  ACTIONS,
  can,
  canChangeRole,
  canGrantRole,
  isRole,
  PERMISSIONS,
  ROLES,
  WRITE_ACTIONS,
} from './rbac';

describe('permission matrix', () => {
  it('has an explicit boolean for every role × action, with no undefined cell', () => {
    for (const role of ROLES) {
      for (const action of ACTIONS) {
        expect(
          typeof PERMISSIONS[role][action],
          `PERMISSIONS.${role}["${action}"] must be an explicit boolean`,
        ).toBe('boolean');
      }
    }
  });

  it('declares no role or action twice', () => {
    expect(new Set(ROLES).size).toBe(ROLES.length);
    expect(new Set(ACTIONS).size).toBe(ACTIONS.length);
  });

  it('gives the owner every permission', () => {
    for (const action of ACTIONS) expect(can('owner', action)).toBe(true);
  });

  it('withholds account deletion and billing from an admin', () => {
    expect(can('admin', 'account:delete')).toBe(false);
    expect(can('admin', 'billing:manage')).toBe(false);
    expect(can('admin', 'member:invite')).toBe(true);
  });

  it('never lets an agent touch key material', () => {
    expect(can('agent', 'key:read')).toBe(false);
    expect(can('agent', 'key:create')).toBe(false);
    expect(can('agent', 'key:delete')).toBe(false);
  });

  it('gives client_viewer no write permission anywhere', () => {
    for (const action of WRITE_ACTIONS) {
      expect(can('client_viewer', action), `client_viewer must not hold ${action}`).toBe(false);
    }
  });

  it('classifies every mutating action as a write', () => {
    expect(WRITE_ACTIONS).toContain('bot:write');
    expect(WRITE_ACTIONS).toContain('member:role:set');
    expect(WRITE_ACTIONS).not.toContain('bot:read');
    expect(WRITE_ACTIONS).not.toContain('audit:read');
  });

  it('recognizes only the four documented roles', () => {
    for (const role of ROLES) expect(isRole(role)).toBe(true);
    expect(isRole('superuser')).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });
});

describe('canGrantRole (an invite must never raise anyone above the inviter)', () => {
  it('only an owner can grant owner', () => {
    expect(canGrantRole('owner', 'owner')).toBe(true);
    expect(canGrantRole('admin', 'owner')).toBe(false);
    expect(canGrantRole('agent', 'owner')).toBe(false);
    expect(canGrantRole('client_viewer', 'owner')).toBe(false);
  });

  it('an admin can still grant every role below owner', () => {
    for (const r of ['admin', 'agent', 'client_viewer'] as const) {
      expect(canGrantRole('admin', r)).toBe(true);
    }
  });
});

describe('canChangeRole (an admin can neither mint nor touch an owner)', () => {
  it('lets an owner change anyone to anything', () => {
    expect(canChangeRole('owner', 'admin', 'owner')).toBe(true);
    expect(canChangeRole('owner', 'owner', 'agent')).toBe(true);
  });
  it('blocks an admin promoting to owner', () => {
    expect(canChangeRole('admin', 'agent', 'owner')).toBe(false);
  });
  it('blocks an admin demoting an existing owner', () => {
    expect(canChangeRole('admin', 'owner', 'agent')).toBe(false);
  });
  it('lets an admin move non-owners between non-owner roles', () => {
    expect(canChangeRole('admin', 'agent', 'admin')).toBe(true);
  });
});
