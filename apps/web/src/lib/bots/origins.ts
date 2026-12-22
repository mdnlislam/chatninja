/**
 * Origin allow-list matching. docs/08 § Performance and safety: "origin allow-list per bot
 * (wildcards allowed)", enforced by W5 — an origin that is not on the list gets a 403 and
 * the widget shows the visitor nothing at all.
 *
 * An EMPTY list allows every origin. That is deliberate and is the state a bot is created
 * in: a customer who has not yet reached the Embed tab still gets a working widget, and
 * docs/09 § Embed treats the list as a restriction they opt into. The dashboard says so on
 * the field.
 *
 * A pattern is matched against the origin's host, never against a substring of the whole
 * string: `https://evil-example.com` must not match `https://example.com`, and
 * `https://example.com.evil.net` must not match `*.example.com`.
 */
export function originMatches(pattern: string, origin: string): boolean {
  if (pattern === '*') return true;

  let candidate: URL;
  try {
    candidate = new URL(origin);
  } catch {
    return false;
  }

  // Split the pattern by hand: `https://*.example.com` is not a parseable URL.
  const separator = pattern.indexOf('://');
  if (separator === -1) return false;
  const protocol = `${pattern.slice(0, separator)}:`;
  const hostPattern = pattern.slice(separator + 3).replace(/\/$/, '');

  if (protocol !== candidate.protocol) return false;

  const host = candidate.host;
  if (hostPattern === host) return true;

  if (hostPattern.startsWith('*.')) {
    const suffix = hostPattern.slice(1); // ".example.com"
    // A leading "*." matches one or more labels, never the bare apex and never a host that
    // merely ends with the same characters.
    return host.endsWith(suffix) && host.length > suffix.length;
  }

  return false;
}

/** True when `origin` may embed this bot. A request with no Origin header is same-origin. */
export function originAllowed(allowed: readonly string[], origin: string | null): boolean {
  if (allowed.length === 0) return true;
  if (origin === null || origin === 'null') return false;
  return allowed.some((pattern) => originMatches(pattern, origin));
}
