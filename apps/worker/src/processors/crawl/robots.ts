/**
 * robots.txt parsing and the override gate.
 *
 * docs/05-ingestion.md § Website crawler: "fetch `robots.txt` (obey unless override +
 * verified domain)", and acceptance I7: "Robots disallow honored; override requires
 * verified domain (DNS TXT or meta tag)."
 *
 * The gate is fail-closed on purpose. `respectRobots: false` is a checkbox in the dashboard,
 * and a checkbox is not evidence that the person ticking it owns the site; only a proven
 * domain is. So the override is ignored — robots is obeyed — unless ownership was verified,
 * which is the difference between a customer crawling their own site and us operating an
 * unaccountable scraper on someone else's.
 *
 * The parser follows Google's robots.txt spec on the two points that matter in practice:
 * `*` and `$` wildcards in paths, and longest-match-wins between Allow and Disallow with
 * Allow winning a tie. Anything looser silently over-crawls.
 */

/** docs/05 § Website crawler. Sites allow-list this string, so it must not drift. */
export const USER_AGENT = 'ChatNinjaBot/1.0 (+https://chatninja.ai/bot)';

/** What we match robots groups against — the product token, without the version comment. */
export const ROBOTS_TOKEN = 'chatninjabot';

export interface RobotsRule {
  /** The raw path pattern, `*` and `$` included. */
  pattern: string;
  allow: boolean;
}

export interface RobotsRules {
  rules: readonly RobotsRule[];
  /** Seconds between requests requested by the site, if any. */
  crawlDelaySeconds?: number;
  /** `Sitemap:` directives, which are file-global rather than group-scoped. */
  sitemaps: readonly string[];
  /** True when no group applied to us, i.e. the file places no constraint on this bot. */
  unconstrained: boolean;
}

/** A robots.txt that constrains nothing — what a 404 on /robots.txt means. */
export const ALLOW_ALL: RobotsRules = { rules: [], sitemaps: [], unconstrained: true };

interface Group {
  agents: string[];
  rules: RobotsRule[];
  crawlDelaySeconds?: number;
}

function stripComment(line: string): string {
  const hash = line.indexOf('#');
  return (hash === -1 ? line : line.slice(0, hash)).trim();
}

/**
 * Parses robots.txt into the rules that apply to `token`.
 *
 * Groups are matched by longest agent token, so a site that names `chatninjabot`
 * specifically overrides its `*` group rather than both applying.
 */
export function parseRobots(text: string, token: string = ROBOTS_TOKEN): RobotsRules {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let current: Group | undefined;
  // Consecutive `User-agent` lines share one rule block; the first rule after them ends the
  // agent list, so a later agent line starts a new group.
  let agentBlockOpen = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripComment(rawLine);
    if (line === '') continue;

    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === 'sitemap') {
      if (value !== '') sitemaps.push(value);
      continue;
    }

    if (field === 'user-agent') {
      if (!agentBlockOpen || current === undefined) {
        current = { agents: [], rules: [] };
        groups.push(current);
        agentBlockOpen = true;
      }
      current.agents.push(value.toLowerCase());
      continue;
    }

    if (current === undefined) continue;
    agentBlockOpen = false;

    if (field === 'allow' || field === 'disallow') {
      // `Disallow:` with an empty value is the documented way to allow everything; it is a
      // statement about the group, not a rule, so it must not become a match-everything rule.
      if (value === '') continue;
      current.rules.push({ pattern: value, allow: field === 'allow' });
      continue;
    }

    if (field === 'crawl-delay') {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) current.crawlDelaySeconds = seconds;
    }
  }

  const applicable = selectGroups(groups, token.toLowerCase());
  if (applicable.length === 0) return { rules: [], sitemaps, unconstrained: true };

  const rules = applicable.flatMap((group) => group.rules);
  const delay = applicable.find(
    (group) => group.crawlDelaySeconds !== undefined,
  )?.crawlDelaySeconds;

  return {
    rules,
    sitemaps,
    unconstrained: false,
    ...(delay === undefined ? {} : { crawlDelaySeconds: delay }),
  };
}

/** The groups addressed to us: an exact-ish token match if present, otherwise `*`. */
function selectGroups(groups: Group[], token: string): Group[] {
  let best = 0;
  for (const group of groups) {
    for (const agent of group.agents) {
      if (agent !== '*' && token.startsWith(agent) && agent.length > best) best = agent.length;
    }
  }
  if (best > 0) {
    return groups.filter((group) =>
      group.agents.some((agent) => agent !== '*' && token.startsWith(agent)),
    );
  }
  return groups.filter((group) => group.agents.includes('*'));
}

/** Compiles a robots path pattern, honouring `*` (any run) and a trailing `$` (end anchor). */
function patternToRegExp(pattern: string): RegExp {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const escaped = body.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}${anchored ? '$' : ''}`);
}

/** Length of the matched pattern, ignoring wildcards — Google's specificity measure. */
function specificity(pattern: string): number {
  return pattern.replace(/[*$]/g, '').length;
}

/**
 * Whether robots.txt permits fetching `pathWithQuery` ("/docs/a?x=1").
 *
 * Longest matching pattern wins; an Allow and a Disallow of equal length both matching means
 * the page is allowed, which is what the spec requires and what site owners expect when they
 * write `Disallow: /private/` followed by `Allow: /private/public`.
 */
export function isAllowedByRobots(rules: RobotsRules, pathWithQuery: string): boolean {
  if (rules.unconstrained || rules.rules.length === 0) return true;

  let decision = true;
  let strongest = -1;

  for (const rule of rules.rules) {
    if (!patternToRegExp(rule.pattern).test(pathWithQuery)) continue;
    const weight = specificity(rule.pattern);
    if (weight > strongest || (weight === strongest && rule.allow)) {
      strongest = weight;
      decision = rule.allow;
    }
  }
  return decision;
}

/** Convenience over a full URL: robots patterns are matched against path plus query. */
export function isUrlAllowedByRobots(rules: RobotsRules, url: string): boolean {
  try {
    const parsed = new URL(url);
    return isAllowedByRobots(rules, `${parsed.pathname}${parsed.search}`);
  } catch {
    return false;
  }
}

export interface RobotsPolicyInput {
  /** The source's `respectRobots` setting (docs/04 § sources, website config). */
  respectRobots: boolean;
  /** Whether the account proved ownership of this domain by DNS TXT or meta tag. */
  domainVerified: boolean;
}

export interface RobotsPolicy {
  obey: boolean;
  /** Why, for the crawl log and for the source's error message when it matters. */
  reason: 'respected' | 'overridden-verified' | 'override-denied-unverified';
}

/**
 * I7's gate. An override is honoured only on a verified domain; otherwise robots is obeyed
 * and the caller logs `override-denied-unverified` so the dashboard can explain why the
 * checkbox appeared to do nothing.
 */
export function robotsPolicy(input: RobotsPolicyInput): RobotsPolicy {
  if (input.respectRobots) return { obey: true, reason: 'respected' };
  if (input.domainVerified) return { obey: false, reason: 'overridden-verified' };
  return { obey: true, reason: 'override-denied-unverified' };
}

/** Where robots.txt lives for a URL: always the origin root, never a path-relative file. */
export function robotsUrlFor(url: string): string {
  return new URL('/robots.txt', url).toString();
}
