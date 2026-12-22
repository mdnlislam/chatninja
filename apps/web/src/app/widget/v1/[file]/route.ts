/**
 * GET /widget/v1/:file — serves the built widget bundles.
 *
 * In production these come from `cdn.chatninja.ai` (docs/08 § Embed), which E8 sets up. Until
 * then — and in development, and in every test that loads the widget on a fixture page —
 * they are served from here, so a customer pasting the snippet on localhost gets a working
 * widget with no CDN in the picture.
 *
 * The filename is matched against an allow-list rather than sanitized. `..%2f` and its
 * cousins are a long, losing game against a normalizer; a three-entry set has no game.
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { NotFoundError } from '@chatninja/shared';
import { z } from 'zod';

import { withApi } from '@/lib/api/handler';
import { problemResponse } from '@/lib/api/problem';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SERVABLE: Record<string, string> = {
  'cn.js': 'text/javascript; charset=utf-8',
  'chat.js': 'text/javascript; charset=utf-8',
  'cn.js.map': 'application/json; charset=utf-8',
  'chat.js.map': 'application/json; charset=utf-8',
};

const paramsSchema = z.object({ file: z.string() });

/** Resolved from the repo root, which is the Next app's parent twice over. */
function bundlePath(file: string): string {
  return join(process.cwd(), '..', 'widget', 'dist', 'widget', 'v1', file);
}

export const GET = withApi(
  { public: true, cors: true, paramsSchema },
  async (ctx): Promise<Response> => {
    const contentType = SERVABLE[ctx.params.file];
    if (contentType === undefined) throw new NotFoundError();

    const path = bundlePath(ctx.params.file);
    try {
      const info = await stat(path);
      const stream = Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;
      return new Response(stream, {
        headers: {
          'content-type': contentType,
          'content-length': String(info.size),
          /*
           * docs/08 § Embed: "Bundle URLs versioned, immutable caching; `v1` alias updated
           * on release". `v1` is an ALIAS, so it is not immutable — a release moves it.
           * Five minutes is the compromise the alias forces; the hashed URLs E8 introduces
           * are what get `immutable`.
           */
          'cache-control': 'public, max-age=300',
        },
      });
    } catch {
      // The bundles are built by `pnpm --filter @chatninja/widget build`; a missing file
      // means that has not run, which is a 404 to the browser and a hint in the log.
      return problemResponse(new NotFoundError('Widget bundle not built'), '/widget/v1');
    }
  },
);
