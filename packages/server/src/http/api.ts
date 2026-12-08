import { timingSafeEqual } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname } from 'node:path';
import { isPackId } from '@split-signal/shared';
import { MusicSearchError, type MusicSearch } from '../external/musicbrainz';
import type { Entitlements } from '../billing/entitlements';
import type { Billing, PaddleEvent } from '../billing/paddle';
import { PHOTO_TOKEN, type PhotoProxy } from '../external/photos';
import type { StatsDb } from '../stats/stats-db';

export interface ApiOptions {
  /** Song search for Mixtape; without it /api/music answers 503. */
  music?: MusicSearch;
  /** Geo Picture's photos, served to the Guesser behind tokens (/api/photos). */
  photos?: PhotoProxy;
  /** Where reported photos are logged, one JSON line each (for building a denylist). */
  reportsFile?: string;
  /** Paddle webhooks (/api/paddle/webhook). */
  billing?: Billing | null;
  /** The admin API (/api/admin/*), when SPLIT_SIGNAL_ADMIN_TOKEN is set. */
  admin?: AdminOptions | null;
  /** An account's packs changed (webhook or admin): push them to the player. */
  onAccountChanged?: (userId: string) => void;
  /** The free list changed: refresh lobbies. */
  onCatalogChanged?: () => void;
  now?: () => number;
}

export interface AdminOptions {
  token: string;
  db: StatsDb;
  entitlements: Entitlements;
}

const MAX_QUERY = 80;
const MAX_BODY = 2048;
/** Paddle webhook payloads are a few kilobytes. */
const MAX_WEBHOOK_BODY = 256 * 1024;
/** Reports kept per minute, across everyone, so the log can't be flooded. */
const REPORTS_PER_MINUTE = 30;
/** Photo tokens handed out per minute, across everyone. */
const PHOTO_TOKENS_PER_MINUTE = 240;

/** Counts events in one-minute windows. */
function perMinute(limit: number, now: () => number) {
  let window = { start: 0, count: 0 };
  return (): boolean => {
    const t = now();
    if (t - window.start > 60_000) window = { start: t, count: 0 };
    return ++window.count <= limit;
  };
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res
    .writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    .end(JSON.stringify(body));
}

function readBody(req: IncomingMessage, limit = MAX_BODY): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}

/**
 * The small JSON API next to the game socket: song search (proxied to MusicBrainz) and photo
 * reports. Returns a handler that answers /api/* requests and returns false for anything else.
 */
export function createApiHandler(options: ApiOptions) {
  const now = options.now ?? Date.now;
  const reportAllowed = perMinute(REPORTS_PER_MINUTE, now);
  const tokenAllowed = perMinute(PHOTO_TOKENS_PER_MINUTE, now);

  return (req: IncomingMessage, res: ServerResponse): boolean => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return false;

    if (url.pathname === '/api/music' && req.method === 'GET') {
      const title = (url.searchParams.get('title') ?? '').trim();
      const artist = (url.searchParams.get('artist') ?? '').trim();
      if (
        title.length > MAX_QUERY ||
        artist.length > MAX_QUERY ||
        Math.max(title.length, artist.length) < 2
      ) {
        json(res, 400, { error: 'Search for a song or an artist (2 to 80 characters)' });
        return true;
      }
      if (!options.music) {
        json(res, 503, { error: 'Song search is off on this server' });
        return true;
      }
      options.music.search({ title, artist }).then(
        (songs) => json(res, 200, { songs }),
        (error: unknown) =>
          error instanceof MusicSearchError
            ? json(res, error.status, { error: error.message })
            : json(res, 500, { error: 'Song search failed' }),
      );
      return true;
    }

    if (url.pathname === '/api/report' && req.method === 'POST') {
      void readBody(req).then(async (body) => {
        let parsed: { url?: unknown; token?: unknown } = {};
        try {
          parsed = body === null ? {} : (JSON.parse(body) as typeof parsed);
        } catch {
          // Handled below as a bad request.
        }
        // A file page (from someone who can see it), or a photo token (from a Guesser, who
        // only ever has the token).
        const reported =
          typeof parsed.url === 'string' &&
          /^https:\/\/commons\.wikimedia\.org\/wiki\/File:[^\s]{1,300}$/.test(parsed.url)
            ? parsed.url
            : typeof parsed.token === 'string' && PHOTO_TOKEN.test(parsed.token)
              ? options.photos?.lookup(parsed.token)
              : null;
        if (!reported) {
          json(res, 400, { error: 'Not a photo this server knows' });
          return;
        }
        const t = now();
        if (!reportAllowed()) {
          json(res, 429, { error: 'Too many reports' });
          return;
        }
        if (options.reportsFile) {
          try {
            await mkdir(dirname(options.reportsFile), { recursive: true });
            await appendFile(
              options.reportsFile,
              `${JSON.stringify({ at: new Date(t).toISOString(), url: reported })}\n`,
            );
          } catch (error) {
            console.error('Could not log a photo report', error);
          }
        } else {
          console.log('Photo reported:', reported);
        }
        json(res, 200, { ok: true });
      });
      return true;
    }

    if (url.pathname === '/api/photos' && req.method === 'POST') {
      void readBody(req).then((body) => {
        let photoUrl: unknown;
        try {
          photoUrl = body === null ? null : (JSON.parse(body) as { url?: unknown }).url;
        } catch {
          photoUrl = null;
        }
        if (!options.photos) return json(res, 503, { error: 'Photos are off on this server' });
        if (!tokenAllowed()) return json(res, 429, { error: 'Too many photos, slow down' });
        const token = options.photos.register(photoUrl);
        if (!token) return json(res, 400, { error: 'Not a Wikimedia photo' });
        json(res, 200, { token });
      });
      return true;
    }

    const photo = /^\/api\/photos\/([^/]+)$/.exec(url.pathname);
    if (photo && req.method === 'GET') {
      const token = photo[1]!;
      if (!options.photos || !PHOTO_TOKEN.test(token)) {
        res.writeHead(404).end();
        return true;
      }
      void options.photos.fetchPhoto(token).then((result) => {
        if (!result) {
          res.writeHead(404).end();
          return;
        }
        res
          .writeHead(200, {
            'content-type': result.type,
            'cache-control': 'private, max-age=3600',
            // The photo is shown as-is; nothing in it should run or be sniffed as something else.
            'x-content-type-options': 'nosniff',
          })
          .end(result.body);
      });
      return true;
    }

    if (url.pathname === '/api/paddle/webhook' && req.method === 'POST') {
      const billing = options.billing;
      if (!billing) {
        json(res, 404, { error: 'Payments are off' });
        return true;
      }
      void readBody(req, MAX_WEBHOOK_BODY).then((raw) => {
        const signature = req.headers['paddle-signature'];
        if (
          raw === null ||
          !billing.verify(raw, typeof signature === 'string' ? signature : undefined)
        ) {
          json(res, 401, { error: 'Bad signature' });
          return;
        }
        let event: PaddleEvent;
        try {
          event = JSON.parse(raw) as PaddleEvent;
        } catch {
          json(res, 400, { error: 'Bad JSON' });
          return;
        }
        if (typeof event.event_id !== 'string' || typeof event.event_type !== 'string') {
          json(res, 400, { error: 'Not an event' });
          return;
        }
        try {
          const changed = billing.handle(event);
          if (changed) options.onAccountChanged?.(changed);
          json(res, 200, { ok: true });
        } catch (error) {
          console.error('Paddle webhook failed', event.event_type, error);
          // A 5xx makes Paddle retry later.
          json(res, 500, { error: 'Failed' });
        }
      });
      return true;
    }

    if (url.pathname.startsWith('/api/admin/')) {
      handleAdmin(req, res, url, options);
      return true;
    }

    json(res, 404, { error: 'No such API' });
    return true;
  };
}

/** Whether a request carries the admin token (compared in constant time). */
function isAdmin(req: IncomingMessage, token: string): boolean {
  const given = Buffer.from(req.headers.authorization ?? '');
  const expected = Buffer.from(`Bearer ${token}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * The admin API, for the operator with SPLIT_SIGNAL_ADMIN_TOKEN:
 *   GET  /api/admin/free-puzzles              the free list
 *   PUT  /api/admin/free-puzzles              { puzzles: [ids] } or { puzzles: null } (default)
 *   GET  /api/admin/users/<id>                account, billing, purchases, payments, paid starts
 *   POST /api/admin/users/<id>/packs          { grant: 'starter' | 'founder' } or { revoke: ... }
 *   POST /api/admin/users/<id>/unflag         lift a refund or dispute flag
 *   GET  /api/admin/events?days=7             event counts
 */
function handleAdmin(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  options: ApiOptions,
): void {
  const admin = options.admin;
  if (!admin || !isAdmin(req, admin.token)) {
    json(res, 404, { error: 'No such API' });
    return;
  }
  const route = url.pathname.slice('/api/admin/'.length);
  if (route === 'free-puzzles' && req.method === 'GET') {
    json(res, 200, { freePuzzles: admin.entitlements.freePuzzles() });
    return;
  }
  if (route === 'events' && req.method === 'GET') {
    const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days') ?? 7) || 7));
    const now = options.now ?? Date.now;
    json(res, 200, { days, events: admin.db.eventCounts(now() - days * 86_400_000) });
    return;
  }
  const account = /^users\/(\d+)$/.exec(route);
  if (account && req.method === 'GET') {
    const userId = account[1]!;
    const found = admin.db.user(userId);
    if (!found) return json(res, 404, { error: 'No such user' });
    json(res, 200, {
      user: found,
      billing: admin.db.billing(userId),
      purchases: admin.db.purchases(userId),
      payments: admin.db.payments(userId),
      paidStarts: admin.db.entitlementLog(userId),
    });
    return;
  }
  const user = /^users\/(\d+)\/(packs|unflag)$/.exec(route);
  if ((route === 'free-puzzles' && req.method === 'PUT') || (user && req.method === 'POST')) {
    void readBody(req).then((raw) => {
      let body: Record<string, unknown>;
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        json(res, 400, { error: 'Bad JSON' });
        return;
      }
      if (route === 'free-puzzles') {
        const puzzles = body.puzzles;
        if (
          puzzles !== null &&
          !(Array.isArray(puzzles) && puzzles.every((p) => typeof p === 'string'))
        ) {
          json(res, 400, { error: 'puzzles must be a list of puzzle ids, or null' });
          return;
        }
        const problem = admin.entitlements.setFreePuzzles(puzzles as string[] | null);
        if (problem) {
          json(res, 400, { error: problem });
          return;
        }
        options.onCatalogChanged?.();
        json(res, 200, { freePuzzles: admin.entitlements.freePuzzles() });
        return;
      }
      const userId = user![1]!;
      if (!admin.db.user(userId)) {
        json(res, 404, { error: 'No such user' });
        return;
      }
      if (user![2] === 'unflag') {
        admin.db.unflag(userId);
        json(res, 200, { ok: true });
        return;
      }
      const { grant, revoke } = body;
      if (isPackId(grant) && revoke === undefined) {
        admin.db.grantPack(userId, grant, 'admin');
      } else if (isPackId(revoke) && grant === undefined) {
        admin.db.revokePack(userId, revoke);
      } else {
        json(res, 400, { error: "send { grant: 'starter' | 'founder' } or { revoke: ... }" });
        return;
      }
      options.onAccountChanged?.(userId);
      json(res, 200, { user: admin.db.user(userId) });
    });
    return;
  }
  json(res, 404, { error: 'No such API' });
}
