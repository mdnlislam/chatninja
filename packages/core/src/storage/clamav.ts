/**
 * ClamAV INSTREAM client: scans a file before anyone can open it (docs/16 § Abuse controls).
 *
 * Speaks the clamd TCP protocol rather than shelling out to `clamdscan`, so the server does
 * not need the CLI and tests can drive a fake daemon over a local port.
 */
import { createConnection } from 'node:net';

import { logger } from '@chatninja/shared';

export interface ScanResult {
  clean: boolean;
  /** ClamAV's signature name, shown to the owner so "why was my file rejected" is answerable. */
  signature?: string | undefined;
}

export interface VirusScanner {
  scan(buffer: Buffer, filename: string): Promise<ScanResult>;
}

export interface ClamAvOptions {
  host: string;
  port: number;
  timeoutMs?: number | undefined;
}

/** clamd's documented chunk ceiling for INSTREAM. */
const CHUNK = 8192;
const DEFAULT_TIMEOUT_MS = 30_000;

function encodeLength(length: number): Buffer {
  const buf = Buffer.allocUnsafe(4);
  buf.writeUInt32BE(length, 0);
  return buf;
}

/**
 * One INSTREAM session: `zINSTREAM\0`, length-prefixed chunks, a zero-length terminator,
 * then a single reply line (`stream: OK` or `stream: <sig> FOUND`).
 */
export async function clamAvInstream(buffer: Buffer, options: ClamAvOptions): Promise<string> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise<string>((resolve, reject) => {
    const socket = createConnection({ host: options.host, port: options.port });
    const chunks: Buffer[] = [];
    let settled = false;

    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      reject(error);
    };

    const timer = setTimeout(
      () => fail(new Error(`ClamAV scan timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );

    socket.once('connect', () => {
      socket.write('zINSTREAM\0');
      for (let offset = 0; offset < buffer.byteLength; offset += CHUNK) {
        const slice = buffer.subarray(offset, offset + CHUNK);
        socket.write(encodeLength(slice.byteLength));
        socket.write(slice);
      }
      socket.write(encodeLength(0));
    });

    socket.on('data', (data: Buffer) => {
      chunks.push(data);
    });

    socket.once('end', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8').trim());
    });

    socket.once('error', (error: Error) => fail(error));
  });
}

export function parseClamAvReply(reply: string): ScanResult {
  // clamd ends a `z` command's reply with a zero byte.
  const trimmed = reply.replace(/\0/g, '').trim();
  if (/^stream: OK$/.test(trimmed)) return { clean: true };

  const found = /:\s*(.+?)\s+FOUND\s*$/i.exec(trimmed);
  // Anything else, an empty reply included, means the file was not scanned.
  if (!found) throw new Error(`ClamAV did not scan the file: ${trimmed || 'empty reply'}`);
  return { clean: false, signature: found[1] };
}

export function createClamAvScanner(options: ClamAvOptions): VirusScanner {
  return {
    async scan(buffer, filename) {
      const reply = await clamAvInstream(buffer, options);
      const result = parseClamAvReply(reply);
      if (!result.clean) {
        logger().warn({ filename, signature: result.signature }, 'ClamAV rejected a file');
      }
      return result;
    },
  };
}
