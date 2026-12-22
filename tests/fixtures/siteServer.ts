/**
 * Fixture site for docs/05 I1–I7: a sitemap index, robots.txt, a JavaScript-only page,
 * 404s, and mutable page bodies so I5 can change three pages and count re-embeds.
 */
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';

export interface SiteAsset {
  body: string | Buffer;
  contentType: string;
  status?: number;
}

export interface FixtureSite {
  origin: string;
  url: (path: string) => string;
  /** HTML for `/p/{n}`, unique per page so hashes never collide. */
  pageHtml: (n: number, extra?: string) => string;
  set: (path: string, asset: SiteAsset) => void;
  setHtml: (path: string, html: string) => void;
  /** Rebuild `/sitemap.xml` plus the nested sitemaps covering `/p/1..pageCount`. */
  publishPages: (pageCount: number) => void;
  close: () => Promise<void>;
}

export function pageHtml(n: number, extra = ''): string {
  const body =
    `This is unique content for page ${n} of the Chat Ninja fixture site. ` +
    `It explains topic ${n} in enough detail for the extractor to treat it as an article. ` +
    `The refund policy for plan ${n} is fourteen days. ${extra}`.trim();
  return (
    `<!doctype html><html lang="en"><head>` +
    `<title>Page ${n}</title>` +
    `<meta name="description" content="Page ${n}">` +
    `</head><body><main><article>` +
    `<h1>Page ${n}</h1><p>${body}</p>` +
    `</article></main></body></html>`
  );
}

function etagFor(body: string | Buffer): string {
  const bytes = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  return `"${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}"`;
}

function sitemapXml(locs: readonly string[]): string {
  const urls = locs.map((loc) => `  <url><loc>${loc}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

function sitemapIndexXml(locs: readonly string[]): string {
  const items = locs.map((loc) => `  <sitemap><loc>${loc}</loc></sitemap>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items}\n</sitemapindex>\n`;
}

export async function startSiteServer(): Promise<FixtureSite> {
  const assets = new Map<string, SiteAsset>();

  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    const asset = assets.get(path);
    if (!asset) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }

    const status = asset.status ?? 200;
    const tag = etagFor(asset.body);
    if (status === 200 && req.headers['if-none-match'] === tag) {
      res.writeHead(304, { etag: tag });
      res.end();
      return;
    }

    const headers: Record<string, string> = {
      'content-type': asset.contentType,
      etag: tag,
    };
    res.writeHead(status, headers);
    res.end(asset.body);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('expected a TCP port');
  const origin = `http://127.0.0.1:${address.port}`;

  const site: FixtureSite = {
    origin,
    url: (path) => `${origin}${path.startsWith('/') ? path : `/${path}`}`,
    pageHtml,
    set(path, asset) {
      assets.set(path, asset);
    },
    setHtml(path, html) {
      assets.set(path, { body: html, contentType: 'text/html; charset=utf-8' });
    },
    publishPages(pageCount) {
      const locs: string[] = [];
      for (let n = 1; n <= pageCount; n += 1) {
        const path = `/p/${n}`;
        site.setHtml(path, pageHtml(n));
        locs.push(site.url(path));
      }
      const mid = Math.ceil(locs.length / 2);
      site.set('/sitemap-a.xml', {
        body: sitemapXml(locs.slice(0, mid)),
        contentType: 'text/xml; charset=utf-8',
      });
      site.set('/sitemap-b.xml', {
        body: sitemapXml(locs.slice(mid)),
        contentType: 'text/xml; charset=utf-8',
      });
      // A urlset at the conventional /sitemap.xml as well as the index: I1 is 1,000
      // entries and some fetchers treat application/xml as skip; text/xml + a flat
      // urlset keeps discovery on the one URL ingest always requests.
      site.set('/sitemap.xml', {
        body: sitemapXml(locs),
        contentType: 'text/xml; charset=utf-8',
      });
      site.set('/sitemap-index.xml', {
        body: sitemapIndexXml([site.url('/sitemap-a.xml'), site.url('/sitemap-b.xml')]),
        contentType: 'text/xml; charset=utf-8',
      });
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };

  site.setHtml(
    '/',
    `<!doctype html><html lang="en"><head><title>Home</title></head>` +
      `<body><main><article><h1>Home</h1>` +
      `<p>Fixture home for the Chat Ninja crawler. Link index lives in the sitemap.</p>` +
      `</article></main></body></html>`,
  );
  site.set('/robots.txt', {
    body:
      'User-agent: ChatNinjaBot\n' + 'Disallow: /private\n' + `Sitemap: ${origin}/sitemap.xml\n`,
    contentType: 'text/plain',
  });
  site.setHtml(
    '/private',
    `<!doctype html><html><head><title>Secret</title></head>` +
      `<body><main><article><h1>Secret</h1>` +
      `<p>This page must never be ingested when robots.txt is honoured. Unique secret body.</p>` +
      `</article></main></body></html>`,
  );
  site.setHtml(
    '/js',
    `<!doctype html><html lang="en"><head><title>Rendered app</title></head>` +
      `<body><div id="root">Loading...</div><script src="/js.js"></script></body></html>`,
  );
  site.set('/js.js', {
    body:
      'document.getElementById("root").textContent = ' +
      '"The rendered article is about refunds and shipping windows for Pro plans. ".repeat(8);',
    contentType: 'application/javascript',
  });
  site.setHtml(
    '/js-auto',
    `<!doctype html><html lang="en"><head><title>Auto render</title></head>` +
      `<body><div id="root">Loading...</div><script src="/js-auto.js"></script></body></html>`,
  );
  site.set('/js-auto.js', {
    body:
      'document.getElementById("root").textContent = ' +
      '"The auto-rendered article covers warranty windows and Pro plan shipping. ".repeat(8);',
    contentType: 'application/javascript',
  });
  site.set('/gone', { body: 'gone', contentType: 'text/plain', status: 404 });

  return site;
}
