/**
 * SSRF guard (docs/16 § Crawler, § Provider base URLs).
 *
 * Two server-side fetchers take a URL from a customer: the crawler and the
 * openai-compatible provider `baseUrl`. Without a check, either can be pointed at
 * `169.254.169.254`, Redis, Mongo or Qdrant on the private network — and the crawler
 * would then embed the response and serve it back through chat.
 *
 * The check is on the RESOLVED address, not the hostname: a name that points at 127.0.0.1
 * is the same attack as the literal. Callers that connect must also pin to the address
 * they validated (see `guardedLookup`), or a DNS answer that changes between the check and
 * the connect (rebinding) walks straight past it.
 */
import type { LookupAddress, LookupOptions } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

function ipv4ToInt(ip: string): number {
  const p = ip.split('.').map(Number) as [number, number, number, number];
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
}

const V4_BLOCKS: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function v4Public(ip: string): boolean {
  const n = ipv4ToInt(ip);
  return !V4_BLOCKS.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (n & mask) === (ipv4ToInt(base) & mask);
  });
}

function v6Public(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return false;

  // IPv4-mapped (::ffff:a.b.c.d or ::ffff:7f00:1) — judge by the embedded v4 address.
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (dotted?.[1]) return v4Public(dotted[1]);
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex?.[1] && hex[2]) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return v4Public(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }

  const first = parseInt(lower.split(':')[0] || '0', 16);
  if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10 link local
  if ((first & 0xff00) === 0xff00) return false; // ff00::/8 multicast
  return true;
}

export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return v4Public(ip);
  if (family === 6) return v6Public(ip);
  return false;
}

/** Local development and the test fixtures serve from localhost; production never may. */
export function privateFetchAllowed(): boolean {
  const deployEnv = process.env['APP_ENV'] || process.env['NODE_ENV'];
  return deployEnv !== 'production' && process.env['ALLOW_PRIVATE_FETCH'] === 'true';
}

export interface GuardOptions {
  allowPrivate?: boolean;
}

export async function assertPublicUrl(raw: string, options: GuardOptions = {}): Promise<void> {
  const allowPrivate = options.allowPrivate ?? privateFetchAllowed();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SsrfBlockedError('That is not a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SsrfBlockedError('Only http and https URLs can be fetched');
  }
  if (allowPrivate) return;

  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) {
    throw new SsrfBlockedError('That address is on a private network');
  }
  if (isIP(host) !== 0) {
    if (!isPublicAddress(host)) throw new SsrfBlockedError('That address is on a private network');
    return;
  }

  let addresses: LookupAddress[];
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new SsrfBlockedError('That host could not be resolved');
  }
  if (addresses.length === 0 || addresses.some((a) => !isPublicAddress(a.address))) {
    throw new SsrfBlockedError('That address is on a private network');
  }
}

/**
 * A `lookup` for undici/net `connect` options: resolves, rejects any non-public answer, and
 * hands the validated address back so the socket connects to exactly what was checked.
 * This is what defeats DNS rebinding and covers every redirect hop, because each hop opens
 * its own connection through here.
 */
export function guardedLookup(
  hostname: string,
  options: LookupOptions,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | LookupAddress[],
    family?: number,
  ) => void,
): void {
  const allowPrivate = privateFetchAllowed();
  lookup(hostname, { all: true }).then(
    (all) => {
      if (all.length === 0 || (!allowPrivate && all.some((a) => !isPublicAddress(a.address)))) {
        callback(new SsrfBlockedError('That address is on a private network'), '');
        return;
      }
      if (options.all) callback(null, all);
      else callback(null, all[0]?.address ?? '', all[0]?.family);
    },
    (err: NodeJS.ErrnoException) => callback(err, ''),
  );
}
