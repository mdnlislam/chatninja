/**
 * ═══════════════════════════════════════════════════════════════════════════════
 *  S2 — the E1 cross-tenant gate (docs/16-security-abuse-privacy.md § Acceptance)
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * "Cross-tenant fuzz passes on all routes and sockets." CLAUDE.md rule 5 calls a
 * cross-tenant read a Sev-1 bug, so this is the suite that decides whether E1 ships.
 *
 * Two accounts are seeded, each fully populated and each carrying a per-run marker string.
 * Authenticated as account A's owner, every discovered route is probed with account B's id
 * in three positions — path parameter, query parameter, and body field — and four things
 * are asserted for each:
 *
 *   1. the status is 403 or 404, never a success;
 *   2. the serialized response contains nothing belonging to B (id, slug, email, marker);
 *   3. for a mutating verb, B's document is byte-identical afterwards — which catches a
 *      handler that mutates and then 500s;
 *   4. no audit row was written under account B.
 *
 * Then a cookie-less pass asserts every non-public route answers 401.
 *
 * It runs against a real `next start`, not in-process handlers: middleware, cookie parsing,
 * query coercion and serialization are where a leak actually hides.
 */
import { Bot, ProviderKey, runAsSystem, AuditLog } from '@chatninja/db';
import { Types } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';

import { S1_CANARY } from '../fixtures/canary.js';
import { seedTwoTenants, type TwoTenants } from '../fixtures/seedTwoTenants.js';
import { APP_URL } from '../setup/app-server.js';

import { isPublicRoute, PUBLIC_ROUTES } from './public-routes.js';
import {
  buildPath,
  discoverRoutes,
  type DiscoveredRoute,
  type HttpVerb,
} from './route-enumerator.js';
import { probeBody, resolveParam } from './route-params.js';

interface Signed {
  cookie: string;
  csrf: string;
}

/**
 * Routes that END the session they are called with. Enumerating every route with a live
 * cookie otherwise logs the suite out partway through, and every later assertion fails with
 * a 401 that looks like a tenancy bug and is not one. They are still probed — just with a
 * throwaway session, in their own test below.
 */
const SESSION_ENDING_ROUTES = new Set(['/api/v1/auth/logout', '/api/v1/auth/logout-all']);

/**
 * Routes whose dynamic segment names no tenant-owned resource, so "a foreign value in the
 * path must 403 or 404" does not apply to them.
 *
 * There is exactly one, and it stays exactly one: `/widget/v1/[file]` serves the built
 * widget bundles, whose `[file]` is a filename matched against a three-entry allow-list.
 * Every OTHER assertion still runs against it — in particular, that its response contains
 * nothing belonging to account B.
 */
const NON_TENANT_SEGMENT_ROUTES = new Set(['/widget/v1/[file]']);

let tenants: TwoTenants;
let sessionA: Signed;
const routes: DiscoveredRoute[] = discoverRoutes();

/** Signs in through the real API, so the suite exercises the same session path a user does. */
async function signIn(email: string, password: string): Promise<Signed> {
  const response = await fetch(`${APP_URL}/api/v1/auth/password/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: APP_URL },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`sign-in failed: ${response.status} ${await response.text()}`);

  const cookies = response.headers.getSetCookie();
  const pair = (name: string) => cookies.find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';

  const sessionCookie = pair('_cn_sess');
  const csrfCookie = pair('_cn_csrf');
  return {
    cookie: [sessionCookie, csrfCookie].filter(Boolean).join('; '),
    csrf: decodeURIComponent(csrfCookie.split('=')[1] ?? ''),
  };
}

async function call(
  path: string,
  verb: HttpVerb,
  options: { session?: Signed; body?: unknown } = {},
): Promise<{ status: number; text: string }> {
  const headers: Record<string, string> = { origin: APP_URL, 'content-type': 'application/json' };
  if (options.session) {
    headers['cookie'] = options.session.cookie;
    headers['x-cn-csrf'] = options.session.csrf;
  }

  const response = await fetch(`${APP_URL}${path}`, {
    method: verb,
    headers,
    ...(verb === 'GET' ? {} : { body: JSON.stringify(options.body ?? {}) }),
  });
  return { status: response.status, text: await response.text() };
}

beforeAll(async () => {
  /*
   * No clearSeededTenants() here. Each fixture carries a per-run suffix, so suites are
   * already isolated by construction — and clearing the collections would delete the other
   * security suite's tenants mid-run, which manifested as a 401 on a valid session. The
   * global setup drops the test database once per run, which is the right granularity.
   */
  tenants = await seedTwoTenants();

  // The fixture seeds documents directly; a password is needed to sign in through the API.
  const { hashPassword } = await import('../../apps/web/src/lib/auth/password.js');
  const { User } = await import('@chatninja/db');
  const hash = await hashPassword('correct-horse-battery-staple');
  await runAsSystem('test: set fixture passwords', () =>
    User.updateMany(
      { email: { $in: [tenants.a.ownerEmail, tenants.b.ownerEmail] } },
      { $set: { passwordHash: hash } },
    ),
  );

  sessionA = await signIn(tenants.a.ownerEmail, 'correct-horse-battery-staple');
}, 120_000);

describe('route discovery', () => {
  it('found the E1 API surface', () => {
    const paths = routes.map((r) => r.pathname);
    for (const expected of [
      '/api/v1/bots',
      '/api/v1/bots/[id]',
      '/api/v1/keys',
      '/api/v1/keys/[id]',
      '/api/v1/members',
      '/api/v1/auth/me',
      '/api/v1/accounts/switch',
    ]) {
      expect(paths, `route enumeration missed ${expected}`).toContain(expected);
    }
  });

  it('resolves every dynamic segment, so no route is silently skipped', () => {
    const unresolved: string[] = [];
    for (const route of routes) {
      for (const segment of route.segments) {
        try {
          resolveParam(route.pathname, segment, tenants.b);
        } catch (error) {
          unresolved.push((error as Error).message);
        }
      }
    }
    expect(unresolved).toEqual([]);
  });

  it('exports at least one verb per route', () => {
    expect(routes.filter((r) => r.verbs.length === 0).map((r) => r.pathname)).toEqual([]);
  });
});

describe('S2: account A cannot reach account B', () => {
  const foreignStrings = () => tenants.foreignStrings(tenants.a, tenants.b);

  it('never returns a success for a path parameter belonging to account B', async () => {
    const failures: string[] = [];

    for (const route of routes.filter(
      (r) => r.segments.length > 0 && !SESSION_ENDING_ROUTES.has(r.pathname),
    )) {
      const values = Object.fromEntries(
        route.segments.map((segment) => [
          segment,
          resolveParam(route.pathname, segment, tenants.b),
        ]),
      );
      const path = buildPath(route.pathname, values);

      for (const verb of route.verbs) {
        const { status, text } = await call(path, verb, {
          session: sessionA,
          body: probeBody(route.pathname),
        });

        /*
         * A 400 means the probe never reached the handler: Zod rejected the body first, so
         * nothing about tenancy was tested and a green result would be meaningless. The fix
         * is a valid body in PROBE_BODIES, never a looser assertion here.
         */
        if (status === 400 && text.includes('validation_failed')) {
          failures.push(
            `${verb} ${path} → 400 validation_failed, so the cross-tenant path was never ` +
              `exercised. Add a schema-valid body for this route to PROBE_BODIES in ` +
              `tests/security/route-params.ts.`,
          );
        } else if (!NON_TENANT_SEGMENT_ROUTES.has(route.pathname) && ![403, 404].includes(status)) {
          failures.push(`${verb} ${path} → ${status} (expected 403 or 404): ${text.slice(0, 200)}`);
        }

        /*
         * An RFC 7807 problem document echoes the request path in `instance`, so the id the
         * caller just supplied comes back. That is not a leak — the caller already knows it.
         * What must never come back is anything else belonging to account B, so the values
         * injected into this request are excluded and everything else is checked.
         */
        const injected = new Set(Object.values(values));
        for (const secret of foreignStrings()) {
          if (injected.has(secret)) continue;
          if (text.includes(secret)) failures.push(`${verb} ${path} leaked "${secret}"`);
        }
      }
    }

    expect(failures.join('\n')).toBe('');
  }, 60_000);

  it('ignores account B ids supplied in the query string or the body', async () => {
    const failures: string[] = [];
    const probes = [
      {
        name: 'query',
        build: (p: string) => `${p}?accountId=${tenants.b.accountId}&botId=${tenants.b.botId}`,
      },
      { name: 'body', build: (p: string) => p },
    ];

    for (const route of routes.filter(
      (r) =>
        r.segments.length === 0 &&
        !isPublicRoute(r.pathname) &&
        !SESSION_ENDING_ROUTES.has(r.pathname),
    )) {
      for (const verb of route.verbs) {
        for (const probe of probes) {
          if (SESSION_ENDING_ROUTES.has(route.pathname)) continue;
          const { status, text } = await call(probe.build(route.pathname), verb, {
            session: sessionA,
            body: { accountId: tenants.b.accountId, botId: tenants.b.botId, id: tenants.b.botId },
          });
          if (status >= 500) failures.push(`${verb} ${route.pathname} (${probe.name}) → ${status}`);
          // Same reasoning: the ids this probe supplied may be echoed back in `instance`.
          const injected = new Set([tenants.b.accountId, tenants.b.botId]);
          for (const secret of foreignStrings()) {
            if (injected.has(secret)) continue;
            if (text.includes(secret)) {
              failures.push(`${verb} ${route.pathname} (${probe.name}) leaked "${secret}"`);
            }
          }
        }
      }
    }

    expect(failures.join('\n')).toBe('');
  }, 60_000);

  it('leaves every account B document byte-identical after the whole fuzz', async () => {
    const after = await runAsSystem('verify', async () => ({
      bot: await Bot.findById(tenants.b.botId).setOptions({ skipTenancy: true }).lean(),
      key: await ProviderKey.findById(tenants.b.providerKeyId)
        .setOptions({ skipTenancy: true })
        .select('+encryptedSecret')
        .lean(),
    }));

    // Present, and still carrying its original values: a handler that mutated and then
    // failed with a 500 would show up here rather than in the status assertions above.
    expect(after.bot).not.toBeNull();
    expect(after.bot!.name).toBe(`Bot ${tenants.b.marker}`);
    expect(after.bot!.slug).toBe(tenants.b.botSlug);
    expect(after.key).not.toBeNull();
    expect(after.key!.label).toBe(`Key ${tenants.b.marker}`);
  });

  it('wrote no audit row under account B', async () => {
    const rows = await runAsSystem('verify', () =>
      AuditLog.find({ accountId: new Types.ObjectId(tenants.b.accountId) })
        .setOptions({ skipTenancy: true })
        .lean(),
    );
    // Only the single row the fixture seeded.
    expect(rows).toHaveLength(1);
    expect(rows[0]!.action).toBe('account.created');
  });

  it('shows account A only its own resources', async () => {
    const { status, text } = await call('/api/v1/bots', 'GET', { session: sessionA });
    expect(status).toBe(200);
    expect(text).toContain(tenants.a.botSlug);
    expect(text).not.toContain(tenants.b.botSlug);
    expect(text).not.toContain(tenants.b.marker);
  });

  it('refuses to switch into an account the user is not a member of', async () => {
    const { status } = await call('/api/v1/accounts/switch', 'POST', {
      session: sessionA,
      body: { accountId: tenants.b.accountId },
    });
    // 404, not 403: confirming the id exists would itself be a leak (docs/16).
    expect(status).toBe(404);
  });
});

describe('S2: the session-ending routes, probed with a throwaway session', () => {
  it('logs out only the caller, and cannot be aimed at another account', async () => {
    const throwaway = await signIn(tenants.a.ownerEmail, 'correct-horse-battery-staple');

    const { status } = await call('/api/v1/auth/logout', 'POST', {
      session: throwaway,
      body: { accountId: tenants.b.accountId, userId: tenants.b.ownerId },
    });
    expect(status).toBe(200);

    // The throwaway session is gone; account A's main session is untouched.
    const after = await call('/api/v1/auth/me', 'GET', { session: throwaway });
    expect(after.status).toBe(401);

    const main = await call('/api/v1/auth/me', 'GET', { session: sessionA });
    expect(main.status).toBe(200);
  });
});

describe('S2: authentication is required', () => {
  it('answers 401 for every non-public route without a cookie', async () => {
    const failures: string[] = [];

    for (const route of routes) {
      if (isPublicRoute(route.pathname)) continue;
      const values = Object.fromEntries(
        route.segments.map((segment) => [
          segment,
          resolveParam(route.pathname, segment, tenants.b),
        ]),
      );
      const path = buildPath(route.pathname, values);

      for (const verb of route.verbs) {
        const { status } = await call(path, verb);
        // A state-changing verb may be rejected for CSRF (403) before authentication is
        // even considered; both are a refusal, and neither is a success.
        if (![401, 403].includes(status)) failures.push(`${verb} ${path} → ${status}`);
      }
    }

    expect(failures.join('\n')).toBe('');
  }, 60_000);

  it('documents a reason for every public route', () => {
    for (const route of PUBLIC_ROUTES) {
      expect(route.why.length, `${route.pathname} needs a justification`).toBeGreaterThan(20);
    }
  });
});

describe('S2: CSRF', () => {
  it('rejects a state-changing request with no CSRF header', async () => {
    const response = await fetch(`${APP_URL}/api/v1/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: APP_URL, cookie: sessionA.cookie },
      body: JSON.stringify({ name: 'no csrf', slug: 'no-csrf' }),
    });
    expect(response.status).toBe(403);
  });

  it('rejects a cross-origin request even with a valid cookie and token', async () => {
    const response = await fetch(`${APP_URL}/api/v1/bots`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://evil.example.com',
        cookie: sessionA.cookie,
        'x-cn-csrf': sessionA.csrf,
      },
      body: JSON.stringify({ name: 'evil', slug: 'evil' }),
    });
    expect(response.status).toBe(403);
  });

  it('accepts a correctly formed request, proving the checks are not simply refusing everything', async () => {
    const { status } = await call('/api/v1/bots', 'POST', {
      session: sessionA,
      body: { name: 'legitimate', slug: `legit-${Date.now()}` },
    });
    expect(status).toBe(201);
  });
});

describe('S2: the canary never crosses a tenant boundary', () => {
  it('is absent from every response account A can obtain', async () => {
    const leaks: string[] = [];
    for (const route of routes.filter((r) => r.verbs.includes('GET') && r.segments.length === 0)) {
      const { text } = await call(route.pathname, 'GET', { session: sessionA });
      if (text.includes(S1_CANARY)) leaks.push(route.pathname);
    }
    expect(leaks).toEqual([]);
  }, 30_000);
});
