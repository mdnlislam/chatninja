/**
 * `withApi` — the single bridge between an HTTP request and the tenant context.
 *
 * docs/16-security-abuse-privacy.md § Tenancy. Request-scoped tenancy enters here.
 * `POST /api/v1/chat` is the one extra caller: it is public, so it re-enters
 * `runWithTenant` on the *bot's* account after resolving the bot with skipTenancy.
 * A grep snapshot in S1 pins the full caller set.
 *
 * Order matters and is fixed:
 *   1. connect to the database
 *   2. resolve the session cookie → user, active account, membership role
 *   3. CSRF and Origin check on state-changing verbs
 *   4. authentication
 *   5. Zod-validate params, query and body
 *   6. permission check against the RBAC matrix
 *   7. run the handler inside runWithTenant
 *
 * The whole handler body — including response serialization — runs inside the tenant scope,
 * so a lazily-evaluated query cannot execute after the scope has exited.
 */
import { randomUUID } from 'node:crypto';

import { connect, runWithTenant } from '@chatninja/db';
import {
  can,
  ForbiddenError,
  logger,
  UnauthorizedError,
  ValidationError,
  type Action,
} from '@chatninja/shared';
import type { z } from 'zod';

import { assertCsrf, requiresCsrf } from '@/lib/api/csrf';
import { problemResponse } from '@/lib/api/problem';
import { hashIp } from '@/lib/auth/hash';
import { resolveSession, sessionCookieName, type ResolvedSession } from '@/lib/auth/session';

export interface ApiContext<TBody = unknown, TQuery = unknown, TParams = unknown> {
  request: Request;
  body: TBody;
  query: TQuery;
  params: TParams;
  session: ResolvedSession;
  requestId: string;
  ipHash: string | null;
}

export interface WithApiOptions<TBody, TQuery, TParams> {
  /** Omit for a public route. A route with no permission still requires a session. */
  permission?: Action;
  /** Set for routes that must work signed-out (login, magic link, health). */
  public?: boolean;
  /**
   * Answer cross-origin browser requests. Only the widget's routes set this: the widget
   * runs on the customer's domain and talks to ours, so without it every call is a CORS
   * failure before the handler is reached.
   *
   * This is NOT the access control. CORS cannot be, because a preflight carries no body
   * and therefore no bot id — there is nothing to check yet. The real control is the
   * per-bot origin allow-list enforced inside the handler (docs/08 acceptance W5), which
   * runs on the request itself. Credentials are never allowed, so a permissive
   * `Access-Control-Allow-Origin` grants a caller nothing it could not get from a server.
   */
  cors?: boolean;
  bodySchema?: z.ZodType<TBody>;
  querySchema?: z.ZodType<TQuery>;
  paramsSchema?: z.ZodType<TParams>;
}

const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '86400',
};

/** Copies a response, adding the CORS headers. Responses are immutable, headers are not. */
function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(CORS_HEADERS)) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** The preflight handler a widget route exports as `OPTIONS`. */
export function corsPreflight(): () => Promise<Response> {
  return () => Promise.resolve(new Response(null, { status: 204, headers: CORS_HEADERS }));
}

/**
 * Next always passes a context object as the second argument, with `params` as a promise —
 * even for a route with no dynamic segment. Typing it as optional makes the generated route
 * types reject the handler, so it is required here and defaulted at the read site.
 */
interface RouteArgs {
  params: Promise<Record<string, string>>;
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

function clientIp(request: Request): string | null {
  // Cloudflare in front of Traefik: CF-Connecting-IP is the only header we trust.
  return request.headers.get('cf-connecting-ip') ?? request.headers.get('x-real-ip') ?? null;
}

function parseOrThrow<T>(schema: z.ZodType<T> | undefined, value: unknown, where: string): T {
  if (!schema) return value as T;
  const result = schema.safeParse(value);
  if (!result.success) throw new ValidationError(`Invalid ${where}`, result.error.issues);
  return result.data;
}

export function withApi<TBody = unknown, TQuery = unknown, TParams = unknown>(
  options: WithApiOptions<TBody, TQuery, TParams>,
  handler: (context: ApiContext<TBody, TQuery, TParams>) => Promise<Response>,
): (request: Request, args: RouteArgs) => Promise<Response> {
  const finish = (response: Response): Response =>
    options.cors === true ? withCors(response) : response;

  return async (request: Request, args: RouteArgs): Promise<Response> => {
    const requestId = request.headers.get('x-request-id') ?? randomUUID();
    const url = new URL(request.url);

    try {
      await connect();

      const session = await resolveSession(readCookie(request, sessionCookieName()));

      if (requiresCsrf(request.method, url.pathname)) {
        assertCsrf(request, session);
      }

      if (!options.public && !session) {
        throw new UnauthorizedError();
      }

      if (options.permission && session && !can(session.role, options.permission)) {
        // A resource belonging to another account answers 404 (the tenancy plugin makes it
        // invisible); a permission the role simply does not hold is an honest 403, because
        // no resource is being confirmed either way.
        throw new ForbiddenError(`Your role (${session.role}) cannot ${options.permission}`);
      }

      // A malformed or absent body is `undefined`, which the Zod schema then rejects with a
      // 400 problem document rather than a 500 from JSON.parse.
      const rawBody: unknown =
        request.method === 'GET' || request.method === 'HEAD'
          ? undefined
          : await request
              .clone()
              .json()
              .then((value: unknown) => value)
              .catch(() => undefined);

      const context: ApiContext<TBody, TQuery, TParams> = {
        request,
        requestId,
        ipHash: hashIp(clientIp(request)),
        body: parseOrThrow(options.bodySchema, rawBody, 'request body'),
        query: parseOrThrow(
          options.querySchema,
          Object.fromEntries(url.searchParams),
          'query string',
        ),
        params: parseOrThrow(options.paramsSchema, (await args.params) ?? {}, 'path parameters'),
        session: session as ResolvedSession,
      };

      if (!session) {
        // Public route: no tenant scope exists, so the handler must not touch a scoped model.
        return finish(await handler(context));
      }

      return finish(
        await runWithTenant(
          {
            accountId: session.accountId,
            userId: session.userId,
            role: session.role,
            requestId,
          },
          () => handler(context),
        ),
      );
    } catch (error) {
      logger().warn({ err: error, requestId, path: url.pathname }, 'request failed');
      return finish(problemResponse(error, url.pathname));
    }
  };
}
