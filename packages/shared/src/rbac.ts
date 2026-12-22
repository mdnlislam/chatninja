/**
 * Roles and the permission matrix. docs/04-data-model.md § memberships defines the
 * roles; docs/09-dashboard.md and docs/15-agency-whitelabel.md define who may do what.
 *
 * The matrix is exhaustive by construction: `Record<Role, Record<Action, boolean>>`
 * means a missing cell is a type error, and rbac.test.ts asserts there is no
 * `undefined` cell at runtime too. That is what prevents an accidental default-allow.
 */
export const ROLES = ['owner', 'admin', 'agent', 'client_viewer'] as const;
export type Role = (typeof ROLES)[number];

export const ACTIONS = [
  'account:read',
  'account:update',
  'account:delete',
  'member:read',
  'member:invite',
  'member:remove',
  'member:role:set',
  'key:read',
  'key:create',
  'key:delete',
  'bot:read',
  'bot:write',
  'bot:delete',
  'conversation:read',
  'conversation:reply',
  'lead:read',
  'audit:read',
  'billing:manage',
] as const;
export type Action = (typeof ACTIONS)[number];

type Matrix = Record<Role, Record<Action, boolean>>;

const OWNER: Record<Action, boolean> = {
  'account:read': true,
  'account:update': true,
  'account:delete': true,
  'member:read': true,
  'member:invite': true,
  'member:remove': true,
  'member:role:set': true,
  'key:read': true,
  'key:create': true,
  'key:delete': true,
  'bot:read': true,
  'bot:write': true,
  'bot:delete': true,
  'conversation:read': true,
  'conversation:reply': true,
  'lead:read': true,
  'audit:read': true,
  'billing:manage': true,
};

export const PERMISSIONS: Matrix = {
  owner: OWNER,
  admin: {
    ...OWNER,
    // Only the owner can delete the account or move money.
    'account:delete': false,
    'billing:manage': false,
  },
  agent: {
    'account:read': true,
    'account:update': false,
    'account:delete': false,
    'member:read': true,
    'member:invite': false,
    'member:remove': false,
    'member:role:set': false,
    // An agent may use a key through a bot but never read or manage key material.
    'key:read': false,
    'key:create': false,
    'key:delete': false,
    'bot:read': true,
    'bot:write': false,
    'bot:delete': false,
    'conversation:read': true,
    'conversation:reply': true,
    'lead:read': true,
    'audit:read': false,
    'billing:manage': false,
  },
  // Read-only client of an agency workspace. Its clientAccountId narrowing lands in E18
  // (docs/15-agency-whitelabel.md); in E1 it simply has no write permission anywhere.
  client_viewer: {
    'account:read': true,
    'account:update': false,
    'account:delete': false,
    'member:read': false,
    'member:invite': false,
    'member:remove': false,
    'member:role:set': false,
    'key:read': false,
    'key:create': false,
    'key:delete': false,
    'bot:read': true,
    'bot:write': false,
    'bot:delete': false,
    'conversation:read': true,
    'conversation:reply': false,
    'lead:read': true,
    'audit:read': false,
    'billing:manage': false,
  },
};

/** Actions that mutate state. Used by rbac.test.ts to assert client_viewer cannot write. */
export const WRITE_ACTIONS: readonly Action[] = ACTIONS.filter((a) =>
  /:(update|delete|create|invite|remove|set|write|reply|manage)$/.test(a),
);

export function can(role: Role, action: Action): boolean {
  return PERMISSIONS[role][action] === true;
}

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/**
 * Whether `inviter` may hand `target` to someone else. Only an owner can make an owner:
 * `member:invite` is held by admins, and without this an admin could mint an owner and
 * thereby gain `account:delete` and `billing:manage` (docs/16 § Roles).
 */
export function canGrantRole(inviter: Role, target: Role): boolean {
  return target !== 'owner' || inviter === 'owner';
}

/** Changing an existing member's role: needs grant rights on the new role AND on the old one. */
export function canChangeRole(actor: Role, current: Role, next: Role): boolean {
  return canGrantRole(actor, next) && canGrantRole(actor, current);
}
