/**
 * The single secret-scrubbing implementation. Two call sites:
 *   1. the pino serializer in ./logger.ts (docs/16 § Secrets — S1)
 *   2. the LLM output filter (docs/16 § Abuse controls: "output filter blocks
 *      strings matching key patterns"), wired up in E4.
 *
 * One implementation, one test suite, so the two can never drift.
 */
export const REDACTED = '[redacted]';

/**
 * Provider key shapes. Ordered longest-prefix-first so `sk-ant-` is consumed
 * before the generic `sk-` pattern can partially match it.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{16,}/g,
  /sk-proj-[A-Za-z0-9_-]{16,}/g,
  /sk-[A-Za-z0-9_-]{20,}/g,
  /AIza[A-Za-z0-9_-]{35}/g,
  /AKIA[0-9A-Z]{16}/g,
  /gsk_[A-Za-z0-9]{20,}/g,
  /xox[abprs]-[A-Za-z0-9-]{10,}/g,
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];

/** Object paths pino must redact structurally, before any serializer runs. */
export const REDACT_LOG_PATHS: readonly string[] = [
  '*.encryptedSecret',
  '*.encryptedValue',
  '*.wrapped',
  '*.apiKey',
  '*.api_key',
  '*.key',
  '*.secret',
  '*.token',
  '*.password',
  '*.passwordHash',
  '*.authorization',
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
];

/**
 * Coerces an arbitrary value to something safe to scan. Objects go through JSON
 * rather than `String()`, whose default `[object Object]` would hide a nested secret
 * from the patterns below instead of removing it.
 */
function stringify(input: unknown): string {
  if (input == null) return '';
  switch (typeof input) {
    case 'string':
      return input;
    case 'number':
    case 'boolean':
    case 'bigint':
      return String(input);
    case 'symbol':
      return input.toString();
    case 'function':
      return '[function]';
    default:
      try {
        return JSON.stringify(input) ?? REDACTED;
      } catch {
        return REDACTED;
      }
  }
}

export function redactString(input: unknown): string {
  if (typeof input !== 'string') return redactString(stringify(input));
  let out = input;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, REDACTED);
  }
  return out;
}

/** Deep-scrubs a value for logging. Depth-capped so a cyclic object cannot hang the logger. */
export function redactDeep(value: unknown, depth = 0): unknown {
  if (depth > 6) return REDACTED;
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, depth + 1));
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
      stack: redactString(value.stack),
    };
  }
  if (value && typeof value === 'object') {
    /*
     * A value with its own toJSON() has already decided how it wants to be serialized —
     * Secret returns '[redacted]'. Enumerating its properties instead would produce a
     * partial object that happens to omit the secret, which is safe but hides whether
     * redaction ran at all.
     */
    const custom = (value as { toJSON?: () => unknown }).toJSON;
    if (typeof custom === 'function') return redactDeep(custom.call(value), depth + 1);

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v, depth + 1);
    return out;
  }
  return value;
}
