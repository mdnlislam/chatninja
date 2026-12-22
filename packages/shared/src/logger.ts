/**
 * The one logger. Two defences run on every record, because S1 (docs/16 § Secrets)
 * must hold even when a caller logs an object it did not inspect:
 *
 *   1. pino's structural `redact.paths` removes known secret-bearing fields.
 *   2. a serializer runs every remaining string through redactString(), which
 *      catches key material embedded in a message, a URL, or an error body.
 *
 * Tests build the same logger over an in-memory stream (tests/setup/memory-logger.ts)
 * so the S1 gate can assert on exact output without reading a file.
 */
import { pino, type DestinationStream, type Logger, type LoggerOptions } from 'pino';

import { redactDeep, REDACT_LOG_PATHS, redactString } from './redact';

export type { Logger };

export interface CreateLoggerOptions {
  level?: string;
  name?: string;
  base?: Record<string, unknown>;
  stream?: DestinationStream;
}

export function loggerOptions(options: CreateLoggerOptions = {}): LoggerOptions {
  return {
    level: options.level ?? process.env['LOG_LEVEL'] ?? 'info',
    ...(options.name === undefined ? {} : { name: options.name }),
    base: { ...options.base },
    redact: { paths: [...REDACT_LOG_PATHS], censor: '[redacted]' },
    formatters: {
      // Scrub the message and every remaining leaf before the record is written.
      log(object) {
        return redactDeep(object) as Record<string, unknown>;
      },
    },
    hooks: {
      logMethod(args, method) {
        const scrubbed = args.map((arg) =>
          typeof arg === 'string' ? redactString(arg) : redactDeep(arg),
        );
        return method.apply(this, scrubbed as Parameters<typeof method>);
      },
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const opts = loggerOptions(options);
  return options.stream ? pino(opts, options.stream) : pino(opts);
}

let root: Logger | undefined;

/** Process-wide logger. Prefer a child bound to the request or job. */
export function logger(): Logger {
  root ??= createLogger();
  return root;
}

/** Test hook: swap the process logger. Returns a restore function. */
export function setLogger(next: Logger): () => void {
  const previous = root;
  root = next;
  return () => {
    root = previous;
  };
}
