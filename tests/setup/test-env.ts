/**
 * Shared knobs for the integration and security projects. Imported by the global setup
 * and by every suite that touches a real service, so the test database name is decided
 * in exactly one place and can never be the development one.
 */
export const TEST_DB_NAME = 'chatninja_test';

/** The security project talks to a real `next start` on this port. */
export const SECURITY_APP_URL = `http://127.0.0.1:${process.env['SECURITY_APP_PORT'] ?? 3100}`;

/** Applied before any module reads the environment. */
export function applyTestEnv(): void {
  process.env['NODE_ENV'] = 'test';
  process.env['APP_ENV'] = 'test';
  process.env['MONGODB_DB'] = TEST_DB_NAME;
  process.env['MONGODB_URI'] ??= 'mongodb://localhost:27017/?replicaSet=rs0';
  process.env['REDIS_URL'] ??= 'redis://localhost:6379';
  process.env['REDIS_PREFIX'] = '{cn-test}';
  // Mailpit is reachable in dev and CI; the in-memory outbox is selected per-suite.
  process.env['EMAIL_PROVIDER'] ??= 'console';
  // Forced, not defaulted: .env sets a chatty level for development.
  process.env['LOG_LEVEL'] = 'silent';
}
