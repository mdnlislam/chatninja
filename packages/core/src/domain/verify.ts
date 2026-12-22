/**
 * Domain ownership for docs/05 acceptance I7: a `respectRobots: false` override is honoured
 * only when the account proved it owns the host, via DNS TXT or a meta tag.
 *
 * Token is `sha256(accountId|host)` truncated, so it is derived rather than stored — there
 * is no verification collection to drift from the account that requested the override.
 */
import { createHash } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';

export const DOMAIN_VERIFY_META = 'chatninja-verify';
export const DOMAIN_VERIFY_TXT_LABEL = '_chatninja-verify';

export function domainVerifyToken(accountId: string, host: string): string {
  return createHash('sha256')
    .update(`${accountId}|${host.toLowerCase()}`, 'utf8')
    .digest('hex')
    .slice(0, 32);
}

export function htmlHasVerifyMeta(html: string, token: string): boolean {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  return tags.some((tag) => {
    const name = /name\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    const content = /content\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    return name?.toLowerCase() === DOMAIN_VERIFY_META && content === token;
  });
}

async function txtHasToken(host: string, token: string): Promise<boolean> {
  try {
    const records = await resolveTxt(`${DOMAIN_VERIFY_TXT_LABEL}.${host}`);
    return records.some((parts) => parts.join('') === token);
  } catch {
    return false;
  }
}

async function metaHasToken(origin: string, token: string): Promise<boolean> {
  try {
    const response = await fetch(origin, {
      signal: AbortSignal.timeout(5_000),
      headers: { accept: 'text/html' },
    });
    if (!response.ok) return false;
    const html = await response.text();
    return htmlHasVerifyMeta(html, token);
  } catch {
    return false;
  }
}

/** True when the account has proven it owns `url`'s host. */
export async function verifyDomainOwnership(accountId: string, url: string): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

  const host = parsed.hostname.toLowerCase();
  const token = domainVerifyToken(accountId, host);
  if (await txtHasToken(host, token)) return true;
  return metaHasToken(parsed.origin, token);
}
