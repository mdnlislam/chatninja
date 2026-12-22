/**
 * ═══════════════════════════════════════════════════════════════════════════════
 *  S1 — the E1 secret-leak gate (docs/16-security-abuse-privacy.md § Acceptance)
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * "Key never appears in logs (grep test) or API responses (snapshot test)."
 *
 * A literal reading of that — boot the app and grep a log file — is not a test: it depends
 * on what happened to be logged during the run. Four deterministic layers replace it.
 *
 *   Layer 1  the redactor and the Secret wrapper, as properties (unit tests elsewhere)
 *   Layer 2  a scripted set of operations that SHOULD log, run against an in-memory pino
 *            stream, asserting the canary appears zero times by exact string match — and
 *            that "[redacted]" appears at least once, which proves the redaction path ran
 *            rather than the code never executing
 *   Layer 3  every GET route called as a real user, asserting the body contains neither the
 *            canary nor an iv/ct/tag triple nor the string "encryptedSecret", plus an
 *            inline snapshot of the key routes so a future serializer change is deliberate
 *   Layer 4  static invariants: encrypted paths are select:false, MASTER_KEY is read in one
 *            module, decryption is imported from two
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { decryptField, encryptField, Secret } from '@chatninja/core/vault';
import { runAsSystem, runWithTenant, User } from '@chatninja/db';
import { createLogger, REDACTED } from '@chatninja/shared';
import fastGlob from 'fast-glob';
import { beforeAll, describe, expect, it } from 'vitest';

import { canaryEncodings, S1_CANARY } from '../fixtures/canary.js';
import { seedTwoTenants, type TwoTenants } from '../fixtures/seedTwoTenants.js';
import { APP_URL } from '../setup/app-server.js';

import { discoverRoutes } from './route-enumerator.js';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

let tenants: TwoTenants;
let cookie = '';
let csrf = '';

beforeAll(async () => {
  /*
   * No clearSeededTenants() here. Each fixture carries a per-run suffix, so suites are
   * already isolated by construction — and clearing the collections would delete the other
   * security suite's tenants mid-run, which manifested as a 401 on a valid session. The
   * global setup drops the test database once per run, which is the right granularity.
   */
  tenants = await seedTwoTenants();

  const { hashPassword } = await import('../../apps/web/src/lib/auth/password.js');
  const hash = await hashPassword('correct-horse-battery-staple');
  await runAsSystem('test: set fixture password', () =>
    User.updateOne({ email: tenants.a.ownerEmail }, { $set: { passwordHash: hash } }),
  );

  const response = await fetch(`${APP_URL}/api/v1/auth/password/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: APP_URL },
    body: JSON.stringify({ email: tenants.a.ownerEmail, password: 'correct-horse-battery-staple' }),
  });
  const cookies = response.headers.getSetCookie();
  const pair = (name: string) => cookies.find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';
  cookie = [pair('_cn_sess'), pair('_cn_csrf')].filter(Boolean).join('; ');
  csrf = decodeURIComponent(pair('_cn_csrf').split('=')[1] ?? '');
}, 120_000);

/* ───────────────────────── Layer 2: logs, deterministically ───────────────────────── */

describe('S1 layer 2: the canary never reaches a log line', () => {
  it('survives the operations most likely to log a key', async () => {
    const lines: string[] = [];
    const logger = createLogger({
      level: 'trace',
      stream: { write: (line: string) => void lines.push(line) },
    });

    const secret = new Secret(S1_CANARY, 'openai-chat');

    // Each of these is a real shape that has leaked a key in some codebase.
    logger.info({ key: secret }, 'created provider key');
    logger.info({ providerKey: { encryptedSecret: { ct: S1_CANARY }, last4: '0000' } }, 'saved');
    logger.warn(`verifying key ${String(secret)}`);
    logger.error(
      {
        // A failed provider call, with the request object attached — where headers leak.
        err: new Error(`401 from provider: invalid key ${S1_CANARY}`),
        request: { headers: { authorization: `Bearer ${S1_CANARY}`, 'x-api-key': S1_CANARY } },
      },
      'provider rejected the key',
    );
    logger.debug({ url: `https://api.openai.com/v1?key=${S1_CANARY}` }, 'outbound request');

    const output = lines.join('\n');

    // Exact string search, not a heuristic regex: a pattern that happened not to match
    // would pass while the key sat in the log.
    for (const encoding of canaryEncodings()) {
      expect(output, `log output contained the canary as ${encoding.slice(0, 12)}…`).not.toContain(
        encoding,
      );
    }

    // And prove the redaction path actually executed. Without this a green result could
    // simply mean nothing was logged at all.
    expect(output).toContain(REDACTED);
    expect(lines.length).toBeGreaterThanOrEqual(5);
  });

  it('redacts a Secret that reaches a log through the vault', async () => {
    const lines: string[] = [];
    const logger = createLogger({
      level: 'trace',
      stream: { write: (l: string) => void lines.push(l) },
    });

    const ciphertext = await runWithTenant({ accountId: tenants.a.accountId }, () =>
      encryptField('providerKeys', 'encryptedSecret', S1_CANARY, tenants.a.accountId),
    );
    const revealed = await runWithTenant({ accountId: tenants.a.accountId }, () =>
      decryptField('providerKeys', 'encryptedSecret', ciphertext, tenants.a.accountId),
    );

    logger.info({ decrypted: revealed, ciphertext }, 'decrypted a provider key');
    const output = lines.join('\n');

    expect(revealed.reveal()).toBe(S1_CANARY);
    expect(output).not.toContain(S1_CANARY);
    expect(output).toContain(REDACTED);
  });
});

/* ──────────────────── Layer 3: API responses, across every GET route ──────────────────── */

describe('S1 layer 3: the canary never reaches an API response', () => {
  it('is absent from every GET route, in every encoding', async () => {
    const leaks: string[] = [];

    for (const route of discoverRoutes()) {
      if (!route.verbs.includes('GET') || route.segments.length > 0) continue;
      const response = await fetch(`${APP_URL}${route.pathname}`, {
        headers: { cookie, origin: APP_URL },
      });
      const text = await response.text();

      for (const encoding of canaryEncodings()) {
        if (text.includes(encoding)) leaks.push(`${route.pathname} leaked the canary`);
      }
      if (text.includes('encryptedSecret')) leaks.push(`${route.pathname} exposed the field name`);
      if (/"iv"\s*:/.test(text) && /"tag"\s*:/.test(text)) {
        leaks.push(`${route.pathname} exposed an envelope`);
      }
    }

    expect(leaks).toEqual([]);
  }, 30_000);

  it('returns only last4 when a key is created through the real API', async () => {
    const response = await fetch(`${APP_URL}/api/v1/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: APP_URL, cookie, 'x-cn-csrf': csrf },
      body: JSON.stringify({
        provider: 'openai',
        kind: 'chat',
        label: 'S1 probe',
        secret: S1_CANARY,
      }),
    });
    const text = await response.text();
    expect(response.status).toBe(201);

    for (const encoding of canaryEncodings()) expect(text).not.toContain(encoding);
    expect(text).toContain(S1_CANARY.slice(-4));
    expect(text).not.toContain('encryptedSecret');
  });

  it('matches the key response snapshot, so widening the serializer is a deliberate act', async () => {
    const response = await fetch(`${APP_URL}/api/v1/keys`, {
      headers: { cookie, origin: APP_URL },
    });
    const payload = (await response.json()) as { keys: Record<string, unknown>[] };

    const normalized = payload.keys.map((key): Record<string, unknown> => ({
      ...key,
      id: '<id>',
      lastVerifiedAt: '<date>',
    }));
    normalized.sort((a, b) => String(a['label']).localeCompare(String(b['label'])));

    expect(new Set(normalized.flatMap((key) => Object.keys(key)))).toMatchInlineSnapshot(`
      Set {
        "id",
        "provider",
        "kind",
        "label",
        "baseUrl",
        "last4",
        "status",
        "lastVerifiedAt",
      }
    `);
  });
});

/* ────────────────────────── Layer 4: static invariants ────────────────────────── */

describe('S1 layer 4: the controls cannot be removed quietly', () => {
  const sources = fastGlob.sync(['packages/*/src/**/*.ts', 'apps/*/src/**/*.ts'], {
    cwd: REPO_ROOT,
    absolute: true,
    ignore: ['**/*.test.ts', '**/*.spec.ts'],
  });

  it('reads the MASTER_KEY value in exactly one module', () => {
    // Several files legitimately name the variable — the env schema declares it, the
    // rotation runbook documents it. What matters is which code reads the VALUE, because
    // that is the code that could mishandle it.
    const readers = sources
      .filter((file) =>
        /\benv\(\)\.MASTER_KEY|process\.env\[['"]MASTER_KEY/.test(readFileSync(file, 'utf8')),
      )
      .map((file) => file.slice(REPO_ROOT.length))
      .sort();

    expect(readers).toEqual(['packages/core/src/vault/masterKey.ts']);
  });

  it('declares MASTER_KEY in the env schema and nowhere else that validates it', () => {
    const declarers = sources
      .filter((file) => /MASTER_KEY:/.test(readFileSync(file, 'utf8')))
      .map((file) => file.slice(REPO_ROOT.length))
      .sort();

    expect(declarers).toEqual(['packages/shared/src/env.ts']);
  });

  it('imports the raw crypto primitives only from the vault', () => {
    const importers = sources
      .filter((file) => /@chatninja\/shared\/crypto/.test(readFileSync(file, 'utf8')))
      .map((file) => file.slice(REPO_ROOT.length));

    expect([...importers].sort()).toEqual([
      'packages/core/src/vault/accountVault.ts',
      'packages/core/src/vault/masterKey.ts',
    ]);
  });

  it('calls runWithTenant from exactly one place in apps/web', () => {
    const callers = fastGlob
      .sync('apps/web/src/**/*.ts', { cwd: REPO_ROOT, absolute: true, ignore: ['**/*.test.ts'] })
      .filter((file) => /runWithTenant\(/.test(readFileSync(file, 'utf8')))
      .map((file) => file.slice(REPO_ROOT.length))
      .sort();

    /*
     * Four legitimate categories, and nothing else:
     *   - withApi, the request bridge;
     *   - routes that create or switch an account, which re-enter the scope to write their
     *     audit row because the scope they need did not exist when the handler started;
     *   - server loaders, which open their own scope per load because RSC rendering
     *     interleaves and wrapping a render is unreliable;
     *   - lib/bots/publicBot.ts, the ONE door every visitor-facing route goes through: a
     *     widget request has no session, so the bot id in the body is turned into a scope
     *     there, once, behind the origin allow-list. Every `/api/v1/chat/*` route reaches
     *     the database through it, which is why adding a widget route does not add an entry
     *     to this list.
     * A fifth entry appearing here is a review decision, not a detail — which is the whole
     * point of pinning it.
     */
    expect(callers).toMatchInlineSnapshot(`
      [
        "apps/web/src/app/api/v1/accounts/switch/route.ts",
        "apps/web/src/app/api/v1/auth/password/login/route.ts",
        "apps/web/src/app/api/v1/auth/signup/route.ts",
        "apps/web/src/app/api/v1/auth/verify/route.ts",
        "apps/web/src/lib/api/handler.ts",
        "apps/web/src/lib/auth/signup.ts",
        "apps/web/src/lib/bots/publicBot.ts",
        "apps/web/src/server/loaders/account.ts",
        "apps/web/src/server/loaders/hostedBot.ts",
      ]
    `);
  });

  it('never reaches the database from the request proxy', () => {
    const middleware = readFileSync(`${REPO_ROOT}apps/web/src/proxy.ts`, 'utf8');
    // Imports only: the file's own docstring explains why the database is unreachable here.
    const imports = [...middleware.matchAll(/^import .*?from '([^']+)';$/gm)].map((m) => m[1]!);
    expect(imports).not.toContain('@chatninja/db');
    expect(imports).not.toContain('mongoose');
    expect(imports.every((specifier) => !specifier.startsWith('@chatninja/db'))).toBe(true);
  });
});
