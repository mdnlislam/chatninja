/**
 * One schema for every environment variable. CLAUDE.md: "Never store secrets in code.
 * Use `.env.example` with every variable documented." tests/smoke/env.test.ts asserts
 * bidirectional parity between this schema and `.env.example`, so the promise is
 * enforced rather than aspirational.
 */
import { z } from 'zod';

const bool = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0', ''])])
  .transform((v) => v === true || v === 'true' || v === '1');

const optionalString = z.string().trim().default('');

const serverEnvObject = z.object({
  // App
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /**
   * The DEPLOYMENT environment, which is not the same thing as NODE_ENV.
   * `next start` forces NODE_ENV=production even when a test harness drives it, so
   * keying the production-only guards below off NODE_ENV would make them fire against
   * a local test server. APP_ENV is set by the deployment, defaults to NODE_ENV, and is
   * the only thing those guards consult.
   */
  // An empty value in .env.example means "unset", i.e. follow NODE_ENV.
  APP_ENV: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['development', 'test', 'staging', 'production']).optional(),
  ),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_URL: z.string().url(),
  API_URL: z.string().url(),

  // MongoDB
  MONGODB_URI: z.string().min(1),
  MONGODB_DB: z.string().min(1),

  // Redis. Empty is fine on a single web process and a single worker; several instances need it to
  // share rate limits and queued emails.
  REDIS_URL: optionalString,
  REDIS_PREFIX: z.string().min(1).default('{cn}'),

  // Files sent in chat. Without Cloudinary credentials the attach button is hidden and text
  // chat works as before. `local` keeps files on this machine and is refused in production.
  STORAGE_PROVIDER: z.enum(['cloudinary', 'local']).default('cloudinary'),
  CLOUDINARY_CLOUD_NAME: optionalString,
  CLOUDINARY_API_KEY: optionalString,
  CLOUDINARY_API_SECRET: optionalString,
  CLOUDINARY_FOLDER: optionalString,

  // Virus scanner. Without it production accepts images only (docs/16 § Abuse controls).
  CLAMAV_HOST: optionalString,
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),

  // Crypto and auth
  MASTER_KEY: z.string().min(1),
  MASTER_KEY_PREVIOUS: optionalString,
  SESSION_COOKIE_NAME: z.string().min(1).default('_cn_sess'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  SESSION_ABSOLUTE_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(90),
  MAGIC_LINK_TTL_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  COOKIE_DOMAIN: optionalString,
  IP_HASH_SALT_SECRET: z.string().min(1),

  // Email
  EMAIL_PROVIDER: z.enum(['console', 'smtp', 'resend']).default('console'),
  EMAIL_FROM: z.string().min(1),
  SMTP_URL: optionalString,
  RESEND_API_KEY: optionalString,

  // Worker
  WORKER_QUEUES: z.string().min(1).default('all'),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),

  // Observability
  METRICS_ENABLED: bool.default(true),

  // Abuse controls (E4)
  TURNSTILE_SECRET_KEY: optionalString,
  RATE_LIMIT_VISITOR_PER_10M: z.coerce.number().int().min(1).default(20),
  RATE_LIMIT_TENANT_PER_HOUR: z.coerce.number().int().min(1).default(5000),
  RATE_LIMIT_MAGIC_LINK_PER_HOUR: z.coerce.number().int().min(1).default(5),

  // Test-only
  // Optional: the application server must boot without the test-only variables. They are
  // documented in .env.example so a contributor knows they exist, and defaulted so a
  // production container is not required to define them.
  PLAYWRIGHT_BASE_URL: z.string().url().default('http://localhost:3000'),
  S1_CANARY_KEY: z.string().min(1).default('sk-canary-S1-DO-NOT-LEAK-0000000000000000'),
});

export const serverEnvSchema = serverEnvObject.superRefine((env, ctx) => {
  const masterKey = Buffer.from(env.MASTER_KEY, 'base64');
  if (masterKey.length !== 32) {
    ctx.addIssue({
      code: 'custom',
      path: ['MASTER_KEY'],
      message: `MASTER_KEY must be 32 bytes base64-encoded (got ${masterKey.length}). Generate with: openssl rand -base64 32`,
    });
  }
  if (
    env.MASTER_KEY_PREVIOUS !== '' &&
    Buffer.from(env.MASTER_KEY_PREVIOUS, 'base64').length !== 32
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['MASTER_KEY_PREVIOUS'],
      message: 'MASTER_KEY_PREVIOUS, when set, must also be 32 bytes base64-encoded.',
    });
  }
  if (env.EMAIL_PROVIDER === 'smtp' && env.SMTP_URL === '') {
    ctx.addIssue({
      code: 'custom',
      path: ['SMTP_URL'],
      message: 'SMTP_URL is required when EMAIL_PROVIDER=smtp.',
    });
  }
  if (env.EMAIL_PROVIDER === 'resend' && env.RESEND_API_KEY === '') {
    ctx.addIssue({
      code: 'custom',
      path: ['RESEND_API_KEY'],
      message: 'RESEND_API_KEY is required when EMAIL_PROVIDER=resend.',
    });
  }
  const deployEnv = env.APP_ENV ?? env.NODE_ENV;
  if (deployEnv === 'production') {
    if (env.TURNSTILE_SECRET_KEY === '' || env.TURNSTILE_SECRET_KEY === 'test') {
      ctx.addIssue({
        code: 'custom',
        path: ['TURNSTILE_SECRET_KEY'],
        message:
          'TURNSTILE_SECRET_KEY must be a real secret in production; without it the captcha accepts the token "pass".',
      });
    }
    if (env.STORAGE_PROVIDER === 'local') {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_PROVIDER'],
        message: 'STORAGE_PROVIDER=local is for development only. Use cloudinary in production.',
      });
    }
    if (env.EMAIL_PROVIDER === 'console') {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_PROVIDER'],
        message: 'EMAIL_PROVIDER=console would silently drop production mail.',
      });
    }
    if (env.COOKIE_DOMAIN === '') {
      ctx.addIssue({
        code: 'custom',
        path: ['COOKIE_DOMAIN'],
        message:
          'COOKIE_DOMAIN is required in production so app. and api. share the session cookie.',
      });
    }
  }
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

/** The deployment environment: APP_ENV when set, otherwise NODE_ENV. */
export function deploymentEnv(
  source: ServerEnv,
): 'development' | 'test' | 'staging' | 'production' {
  return source.APP_ENV ?? source.NODE_ENV;
}

export function isProduction(source: ServerEnv): boolean {
  return deploymentEnv(source) === 'production';
}

/** Every key the schema declares. Used by the .env.example parity test. */
export const SERVER_ENV_KEYS: readonly string[] = Object.keys(serverEnvObject.shape);

let cached: ServerEnv | undefined;

export function parseServerEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/** Parsed once per process. Throws on the first access if the environment is wrong. */
export function env(): ServerEnv {
  cached ??= parseServerEnv();
  return cached;
}

/** Test hook: clear the memoized environment. */
export function resetEnv(): void {
  cached = undefined;
}
