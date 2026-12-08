import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaticHandler } from './static';

let dir: string;
let server: Server;
let base: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'split-signal-static-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>app</title>');
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)');
  server = createServer(createStaticHandler(dir));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((done) => server.close(done));
  rmSync(dir, { recursive: true, force: true });
});

describe('static handler', () => {
  it('serves files with types and cache headers', async () => {
    const res = await fetch(`${base}/assets/app.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/javascript');
    expect(res.headers.get('cache-control')).toContain('immutable');
  });

  it('falls back to index.html for client routes', async () => {
    const res = await fetch(`${base}/room/ABCD`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<title>app</title>');
  });

  it('404s unknown assets', async () => {
    expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
  });

  it('refuses to escape the root', async () => {
    // fetch() would normalize the path, so send it raw.
    const status = await new Promise<number | undefined>((done, fail) => {
      get(`${base}/..%2f..%2fetc%2fpasswd`, (res) => {
        res.resume();
        done(res.statusCode);
      }).on('error', fail);
    });
    expect(status).toBe(403);
  });

  it('answers health checks', async () => {
    expect(await (await fetch(`${base}/healthz`)).text()).toBe('ok');
  });
});

describe('static handler with the public site', () => {
  let root: string;
  let siteServer: Server;
  let site: string;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'split-signal-site-'));
    const app = join(root, 'app');
    const pages = join(root, 'site');
    const clips = join(root, 'clips');
    for (const d of [join(app, 'assets'), join(pages, 'games', 'padlock'), clips]) {
      mkdirSync(d, { recursive: true });
    }
    writeFileSync(join(app, 'index.html'), '<title>app</title>');
    writeFileSync(join(app, 'assets', 'app.js'), 'console.log(1)');
    writeFileSync(join(pages, 'index.html'), '<title>landing</title>');
    writeFileSync(join(pages, '404.html'), '<title>missing</title>');
    writeFileSync(join(pages, 'sitemap.xml'), '<urlset/>');
    writeFileSync(join(pages, 'games', 'padlock', 'index.html'), '<title>padlock</title>');
    writeFileSync(join(clips, 'padlock.mp4'), 'video');
    siteServer = createServer(createStaticHandler(app, { siteDir: pages, clipsDir: clips }));
    await new Promise<void>((done) => siteServer.listen(0, '127.0.0.1', done));
    site = `http://127.0.0.1:${(siteServer.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((done) => siteServer.close(done));
    rmSync(root, { recursive: true, force: true });
  });

  const text = async (path: string) => {
    const res = await fetch(`${site}${path}`, { redirect: 'manual' });
    return { status: res.status, body: await res.text(), res };
  };

  it('serves the landing page at / and the app at /play and room links', async () => {
    expect((await text('/')).body).toContain('landing');
    expect((await text('/play')).body).toContain('app');
    expect((await text('/BCDF')).body).toContain('app');
    expect((await text('/dev/lab')).body).toContain('app');
    expect((await text('/assets/app.js')).body).toContain('console.log');
  });

  it('serves pages as folders, adding the slash', async () => {
    expect((await text('/games/padlock/')).body).toContain('padlock');
    const bare = await text('/games/padlock');
    expect(bare.status).toBe(301);
    expect(bare.res.headers.get('location')).toBe('/games/padlock/');
    const xml = await text('/sitemap.xml');
    expect(xml.res.headers.get('content-type')).toContain('application/xml');
  });

  it('answers unknown pages with the site 404, and moved the old privacy page', async () => {
    const missing = await text('/no-such-page');
    expect(missing.status).toBe(404);
    expect(missing.body).toContain('missing');
    expect((await text('/games/nope/')).status).toBe(404);
    const old = await text('/privacy.html');
    expect(old.status).toBe(301);
    expect(old.res.headers.get('location')).toBe('/privacy/');
  });

  it('serves uploaded clips', async () => {
    const clip = await text('/clips/padlock.mp4');
    expect(clip.status).toBe(200);
    expect(clip.res.headers.get('content-type')).toBe('video/mp4');
    expect((await text('/clips/other.mp4')).status).toBe(404);
  });

  it('lists uploaded clips at /clips/index.json', async () => {
    writeFileSync(join(root, 'clips', 'notes.txt'), 'not a clip');
    const list = await text('/clips/index.json');
    expect(list.status).toBe(200);
    expect(JSON.parse(list.body)).toEqual(['padlock.mp4']);
  });
});

describe('static handler with the site but no clips folder', () => {
  it('lists no clips', async () => {
    const root = mkdtempSync(join(tmpdir(), 'split-signal-site-'));
    mkdirSync(join(root, 'site'));
    writeFileSync(join(root, 'site', 'index.html'), '<title>landing</title>');
    const server = createServer(
      createStaticHandler(join(root, 'app'), {
        siteDir: join(root, 'site'),
        clipsDir: join(root, 'missing'),
      }),
    );
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const port = (server.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/clips/index.json`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
    await new Promise((done) => server.close(done));
    rmSync(root, { recursive: true, force: true });
  });
});
