import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

export interface StaticOptions {
  /**
   * The public site (packages/site/dist). When it's built, it owns / and its pages, the app moves
   * to /play, and unknown paths get the site's 404 page. Without it the app answers everything.
   */
  siteDir?: string;
  /** Gameplay clips served at /clips/<file>, uploaded after the site is built. */
  clipsDir?: string;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** The clip files (WebM, MP4) in the clips folder, sorted; none if it doesn't exist. */
function listClips(dir: string | null): string[] {
  if (!dir) return [];
  try {
    return readdirSync(dir)
      .filter((f) => /\.(webm|mp4)$/.test(f))
      .sort();
  } catch {
    return [];
  }
}

/** A path inside root, or null if it would escape it. */
function inside(root: string, pathname: string): string | null {
  const file = resolve(root, `.${pathname}`);
  return file === root || file.startsWith(root + sep) ? file : null;
}

/** The app's own routes: /play, a room link (/BCDF) and the developer pages under /dev. */
const APP_ROUTE = /^\/(play\/?|[A-Za-z]{4}\/?|dev\/[\w-]+)$/;

/**
 * Serves the public site and the built client bundle. The app falls back to index.html for its
 * client-side routes.
 */
export function createStaticHandler(root: string, options: StaticOptions = {}) {
  const rootDir = resolve(root);
  const indexFile = join(rootDir, 'index.html');
  const siteDir = options.siteDir ? resolve(options.siteDir) : null;
  const clipsDir = options.clipsDir ? resolve(options.clipsDir) : null;
  const hasSite = () => siteDir !== null && existsSync(join(siteDir, 'index.html'));

  const send = (
    req: IncomingMessage,
    res: ServerResponse,
    file: string,
    status = 200,
    cache = 'no-cache',
  ) => {
    res.writeHead(status, {
      'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': cache,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(file).pipe(res);
  };

  return (req: IncomingMessage, res: ServerResponse): void => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }

    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const site = hasSite() ? siteDir : null;
    if (site) {
      if (pathname === '/privacy.html') {
        // The old privacy page, linked from Google's OAuth consent screen.
        res.writeHead(301, { location: '/privacy/' }).end();
        return;
      }
      if (pathname === '/clips/index.json') {
        // One request tells the site's pages which clips exist, instead of a 404 per probe.
        res
          .writeHead(200, {
            'content-type': 'application/json',
            'cache-control': 'public, max-age=300',
          })
          .end(JSON.stringify(listClips(clipsDir)));
        return;
      }
      if (clipsDir && pathname.startsWith('/clips/')) {
        const clip = inside(clipsDir, pathname.slice('/clips'.length));
        if (clip && isFile(clip)) return send(req, res, clip, 200, 'public, max-age=3600');
        res.writeHead(404).end();
        return;
      }
      const page = inside(site, pathname);
      if (!page) {
        res.writeHead(403).end();
        return;
      }
      if (isFile(page)) return send(req, res, page);
      if (isDir(page) && isFile(join(page, 'index.html'))) {
        if (!pathname.endsWith('/')) {
          res.writeHead(301, { location: `${pathname}/${url.search}` }).end();
          return;
        }
        return send(req, res, join(page, 'index.html'));
      }
    }

    if (!existsSync(indexFile)) {
      res
        .writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
        .end(
          'Split Signal server is running, but the client is not built.\n' +
            'In development, open the Vite dev server instead (http://localhost:5173).',
        );
      return;
    }

    const file = inside(rootDir, pathname);
    if (!file) {
      res.writeHead(403).end();
      return;
    }
    if (isFile(file)) {
      const immutable = file.startsWith(join(rootDir, 'assets') + sep);
      return send(
        req,
        res,
        file,
        200,
        immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    }
    // Unknown asset paths are real 404s; with the site, so are unknown pages.
    if (extname(pathname) || (site && !APP_ROUTE.test(pathname))) {
      const notFound = site ? join(site, '404.html') : null;
      if (notFound && !extname(pathname) && isFile(notFound)) {
        return send(req, res, notFound, 404);
      }
      res.writeHead(404).end();
      return;
    }
    send(req, res, indexFile);
  };
}
