/**
 * Server-side sessions.
 *
 * Not Auth.js, and not a stateless JWT (DECISIONS-LOG.md). Two requirements decide it: the
 * session must resolve `activeAccountId` plus the membership role and push them into the
 * tenant context, and it must support revocation, immediate role-change propagation, and
 * account switching — none of which a self-contained token gives you.
 *
 * Cookie value: `v1.<base64url(sessionId)>.<base64url(rawToken)>`
 *   - the id makes lookup a single indexed findOne;
 *   - only sha256(rawToken) is stored, compared in constant time.
 *
 * The cookie name is `_cn_sess`, deliberately NOT `_cn_sid`: docs/02 reserves `_cn_sid` and
 * `_cn_uid` for the visitor widget, and a collision between a visitor cookie and a
 * dashboard session would be a real bug. session.test.ts asserts the names differ.
 */
import { SESSION } from '@chatninja/core/config';
import { Membership, runAsSystem, Session, User } from '@chatninja/db';
import { env, isProduction, type Role } from '@chatninja/shared';
import { Types } from 'mongoose';

import { randomToken, safeEqual, sha256 } from '@/lib/auth/hash';

const COOKIE_VERSION = 'v1';

export interface SessionCookie {
  sessionId: string;
  rawToken: string;
}

export interface ResolvedSession {
  sessionId: string;
  userId: string;
  accountId: string;
  role: Role;
  email: string;
  csrfSecret: string;
  mfaSatisfied: boolean;
}

export function sessionCookieName(): string {
  return env().SESSION_COOKIE_NAME;
}

export function csrfCookieName(): string {
  return '_cn_csrf';
}

export function encodeSessionCookie(sessionId: string, rawToken: string): string {
  return [COOKIE_VERSION, Buffer.from(sessionId, 'hex').toString('base64url'), rawToken].join('.');
}

/** Returns undefined for anything malformed; a bad cookie is simply "not signed in". */
export function parseSessionCookie(value: string | undefined): SessionCookie | undefined {
  if (!value) return undefined;
  const [version, encodedId, rawToken] = value.split('.');
  if (version !== COOKIE_VERSION || !encodedId || !rawToken) return undefined;

  const idBytes = Buffer.from(encodedId, 'base64url');
  if (idBytes.length !== 12) return undefined;
  return { sessionId: idBytes.toString('hex'), rawToken };
}

export interface CookieAttributes {
  name: string;
  value: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'lax';
  path: string;
  maxAge: number;
  domain?: string;
}

/**
 * `SameSite=Lax`, not `Strict`: a magic link clicked from an email is a cross-site
 * navigation, and `Strict` would drop the cookie and land the user on a signed-out page.
 * That is precisely why SameSite cannot be the CSRF defence on its own — see ../api/csrf.ts.
 */
export function sessionCookieAttributes(value: string, maxAgeSeconds: number): CookieAttributes {
  const domain = env().COOKIE_DOMAIN;
  return {
    name: sessionCookieName(),
    value,
    httpOnly: true,
    secure: isProduction(env()),
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeSeconds,
    ...(domain === '' ? {} : { domain }),
  };
}

/** Readable by the client so it can echo the double-submit header. Not HttpOnly by design. */
export function csrfCookieAttributes(value: string, maxAgeSeconds: number): CookieAttributes {
  return {
    ...sessionCookieAttributes(value, maxAgeSeconds),
    name: csrfCookieName(),
    httpOnly: false,
  };
}

export interface CreateSessionInput {
  userId: string;
  accountId: string;
  userAgent?: string | null;
  ipHash?: string | null;
  mfaSatisfied?: boolean;
}

export interface CreatedSession {
  cookieValue: string;
  csrfToken: string;
  maxAgeSeconds: number;
  sessionId: string;
}

export async function createSession(input: CreateSessionInput): Promise<CreatedSession> {
  const rawToken = randomToken();
  const csrfSecret = randomToken();
  const now = Date.now();
  const rollingMs = env().SESSION_TTL_DAYS * 86_400_000;
  const absoluteMs = env().SESSION_ABSOLUTE_TTL_DAYS * 86_400_000;

  const [session] = await Session.create([
    {
      userId: new Types.ObjectId(input.userId),
      activeAccountId: new Types.ObjectId(input.accountId),
      tokenHash: sha256(rawToken),
      csrfSecret,
      userAgent: input.userAgent ?? null,
      ipHash: input.ipHash ?? null,
      lastSeenAt: new Date(now),
      expiresAt: new Date(now + rollingMs),
      absoluteExpiresAt: new Date(now + absoluteMs),
      mfaSatisfied: input.mfaSatisfied ?? false,
    },
  ]);

  const sessionId = session!._id.toHexString();
  return {
    sessionId,
    cookieValue: encodeSessionCookie(sessionId, rawToken),
    csrfToken: csrfTokenFor(sessionId, csrfSecret),
    maxAgeSeconds: Math.floor(rollingMs / 1000),
  };
}

/** The double-submit value: HMAC of the session id under this session's own secret. */
export function csrfTokenFor(sessionId: string, csrfSecret: string): string {
  return sha256(`${csrfSecret}:${sessionId}`);
}

/**
 * Resolves a cookie to a live session, or undefined. Also refreshes the rolling expiry, but
 * at most once a day so a busy dashboard does not write on every request.
 */
export async function resolveSession(
  cookieValue: string | undefined,
): Promise<ResolvedSession | undefined> {
  const parsed = parseSessionCookie(cookieValue);
  if (!parsed) return undefined;

  const session = await Session.findById(parsed.sessionId).select('+csrfSecret').lean();
  if (!session) return undefined;
  if (session.revokedAt) return undefined;

  const now = Date.now();
  if (session.expiresAt.getTime() <= now) return undefined;
  if (session.absoluteExpiresAt.getTime() <= now) return undefined;
  if (!safeEqual(session.tokenHash, sha256(parsed.rawToken))) return undefined;

  // Runs before the tenant scope exists — resolving this membership is what establishes it.
  const membership = await runAsSystem('auth: resolve the session membership', () =>
    Membership.findOne({ userId: session.userId, accountId: session.activeAccountId })
      .setOptions({ skipTenancy: true })
      .lean(),
  );
  // A revoked membership must sign the user out of that account immediately, which is the
  // property a stateless token could not provide.
  if (!membership) return undefined;

  const user = await User.findById(session.userId).lean();
  if (!user) return undefined;

  if (now - session.lastSeenAt.getTime() > SESSION.refreshAfterMs) {
    await Session.updateOne(
      { _id: session._id },
      {
        $set: {
          lastSeenAt: new Date(now),
          expiresAt: new Date(
            Math.min(
              now + env().SESSION_TTL_DAYS * 86_400_000,
              session.absoluteExpiresAt.getTime(),
            ),
          ),
        },
      },
    );
  }

  return {
    sessionId: session._id.toHexString(),
    userId: session.userId.toHexString(),
    accountId: session.activeAccountId.toHexString(),
    role: membership.role,
    email: user.email,
    csrfSecret: session.csrfSecret,
    mfaSatisfied: session.mfaSatisfied,
  };
}

export async function revokeSession(sessionId: string): Promise<void> {
  await Session.updateOne(
    { _id: new Types.ObjectId(sessionId) },
    { $set: { revokedAt: new Date() } },
  );
}

export async function revokeAllSessionsForUser(userId: string): Promise<number> {
  const result = await Session.updateMany(
    { userId: new Types.ObjectId(userId), revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
  return result.modifiedCount;
}

/** Account switching: re-point the existing session rather than minting a new one. */
export async function switchActiveAccount(sessionId: string, accountId: string): Promise<void> {
  await Session.updateOne(
    { _id: new Types.ObjectId(sessionId) },
    { $set: { activeAccountId: new Types.ObjectId(accountId) } },
  );
}
