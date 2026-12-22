/**
 * Discovers every API route and the verbs it exports, by walking the App Router tree.
 *
 * Automatic enumeration is what makes S1 and S2 keep working as the app grows: a route
 * added in E4 is fuzzed by a suite written in E1, without anyone remembering to add it.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import fastGlob from 'fast-glob';

const APP_DIR = fileURLToPath(new URL('../../apps/web/src/app', import.meta.url));

export const HTTP_VERBS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type HttpVerb = (typeof HTTP_VERBS)[number];

export interface DiscoveredRoute {
  /** URL template with segments intact, e.g. /api/v1/bots/[id] */
  pathname: string;
  verbs: HttpVerb[];
  /** Dynamic segment names, e.g. ['id'] */
  segments: string[];
  file: string;
}

/**
 * Read from source rather than imported: importing a route module would pull in mongoose
 * and the whole server graph into the test process, and the export list is the only thing
 * needed here.
 */
function exportedVerbs(source: string): HttpVerb[] {
  return HTTP_VERBS.filter((verb) =>
    new RegExp(`export\\s+(?:const|async\\s+function|function)\\s+${verb}\\b`).test(source),
  );
}

export function discoverRoutes(): DiscoveredRoute[] {
  const files = fastGlob.sync('**/route.ts', { cwd: APP_DIR, absolute: true }).sort();

  return files.map((file) => {
    const relative = file.slice(APP_DIR.length).replace(/\/route\.ts$/, '');
    // Route groups `(name)` are organisational and do not appear in the URL.
    const pathname = relative.replace(/\/\([^)]+\)/g, '') || '/';
    const segments = [...pathname.matchAll(/\[(\.\.\.)?([^\]]+)\]/g)].map((m) => m[2]!);

    return { pathname, verbs: exportedVerbs(readFileSync(file, 'utf8')), segments, file };
  });
}

/** Substitutes concrete values for the dynamic segments in a template. */
export function buildPath(pathname: string, values: Record<string, string>): string {
  return pathname.replace(/\[(\.\.\.)?([^\]]+)\]/g, (_match, _spread, name: string) => {
    const value = values[name];
    if (value === undefined)
      throw new Error(`No value supplied for segment [${name}] in ${pathname}`);
    return value;
  });
}
