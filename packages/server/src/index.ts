import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { devPuzzles, findPuzzle, puzzles } from '@split-signal/puzzles';
import type { IceServerConfig } from '@split-signal/shared';
import { startServer } from './app';
import { GoogleVerifier } from './auth/google';
import { Entitlements } from './billing/entitlements';
import { Billing, paddleFromEnv } from './billing/paddle';
import { MusicSearch } from './external/musicbrainz';
import { PhotoProxy } from './external/photos';
import { SongIndex } from './external/song-index';
import { AccountService } from './stats/accounts';
import { StatsDb } from './stats/stats-db';

const PORT = Number(process.env.PORT ?? 3001);
// `pnpm dev --puzzle <id>` sets this: every round uses that one puzzle.
const FORCED_PUZZLE = process.env.SPLIT_SIGNAL_PUZZLE || undefined;

function loadCatalog() {
  if (!FORCED_PUZZLE) return puzzles;
  const puzzle = findPuzzle(FORCED_PUZZLE);
  if (!puzzle) {
    const available = [...puzzles, ...devPuzzles].map((p) => p.manifest.id).join(', ');
    console.error(`Unknown puzzle "${FORCED_PUZZLE}". Available: ${available}`);
    process.exit(1);
  }
  return [puzzle];
}

/** SPLIT_SIGNAL_ICE_SERVERS: JSON array of RTCIceServer objects, e.g. to add a TURN server. */
function loadIceServers(): IceServerConfig[] | undefined {
  const raw = process.env.SPLIT_SIGNAL_ICE_SERVERS;
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed as IceServerConfig[];
  } catch {
    // Fall through to the error below.
  }
  console.error('SPLIT_SIGNAL_ICE_SERVERS must be a JSON array of ICE server objects');
  process.exit(1);
}

/**
 * SPLIT_SIGNAL_DEV_LOGIN=1 offers name-only sign-in, to try accounts, the paywall and payments
 * locally without Google. Never on in production.
 */
const DEV_LOGIN =
  process.env.SPLIT_SIGNAL_DEV_LOGIN === '1' && process.env.NODE_ENV !== 'production';

/**
 * SPLIT_SIGNAL_GOOGLE_CLIENT_ID turns on Google sign-in, accounts, stats and the paywall, kept in
 * SQLite at SPLIT_SIGNAL_DB (default data/split-signal.db). Without it (and without dev sign-in)
 * everyone plays as a guest and every puzzle is open.
 */
function loadAccounts(): AccountService | undefined {
  const clientId = process.env.SPLIT_SIGNAL_GOOGLE_CLIENT_ID;
  if (!clientId && !DEV_LOGIN) return undefined;
  const db = new StatsDb(process.env.SPLIT_SIGNAL_DB ?? 'data/split-signal.db');
  const verifier = clientId
    ? new GoogleVerifier(clientId)
    : {
        clientId: null,
        verify: () => Promise.reject(new Error('Google sign-in is not set up')),
      };
  return new AccountService(db, verifier);
}

/**
 * MusicBrainz and Wikimedia ask every app for a User-Agent naming it and a way to reach whoever
 * runs it. SPLIT_SIGNAL_CONTACT sets that (a URL or email); it defaults to the game's site.
 */
const contact = process.env.SPLIT_SIGNAL_CONTACT || 'https://splitsignal.prosssolutions.com';
const userAgent = `SplitSignal/1.0 ( ${contact} )`;

/**
 * Mixtape's songs come from a local index of MusicBrainz's data export when there is one (built by
 * deploy/update-song-index.sh into the data folder, next to the stats database), and from
 * MusicBrainz's API otherwise.
 */
const dataDir = dirname(process.env.SPLIT_SIGNAL_DB ?? 'data/split-signal.db');
const songIndex = new SongIndex(process.env.SPLIT_SIGNAL_SONG_INDEX ?? join(dataDir, 'songs.db'));

const accounts = loadAccounts();
const catalog = loadCatalog();

/** The free list: set it with the admin API, or SPLIT_SIGNAL_FREE_PUZZLES (comma-separated). */
const entitlements = new Entitlements(accounts?.database ?? null, {
  freePuzzlesEnv: process.env.SPLIT_SIGNAL_FREE_PUZZLES,
  catalogIds: catalog.map((p) => p.manifest.id),
});

/** Paddle (PADDLE_ENV, PADDLE_API_KEY, PADDLE_WEBHOOK_SECRET, PADDLE_CLIENT_TOKEN, PADDLE_PRICE_ID). */
const paddle = paddleFromEnv(process.env);
const billing = accounts && paddle ? new Billing(paddle, accounts.database) : null;

/** SPLIT_SIGNAL_ADMIN_TOKEN (at least 24 characters) turns on the admin API. */
const adminToken = process.env.SPLIT_SIGNAL_ADMIN_TOKEN;
if (adminToken && adminToken.length < 24) {
  console.error('SPLIT_SIGNAL_ADMIN_TOKEN must be at least 24 characters; the admin API is off');
}
const server = await startServer({
  port: PORT,
  catalog,
  clientDist: fileURLToPath(new URL('../../client/dist', import.meta.url)),
  siteDist: fileURLToPath(new URL('../../site/dist', import.meta.url)),
  clipsDir: process.env.SPLIT_SIGNAL_CLIPS_DIR ?? join(dataDir, 'clips'),
  iceServers: loadIceServers(),
  accounts,
  music: new MusicSearch({ userAgent, local: songIndex }),
  entitlements,
  billing,
  devLogin: DEV_LOGIN,
  ...(adminToken && adminToken.length >= 24 ? { adminToken } : {}),
  photos: new PhotoProxy({ userAgent }),
  // Reported photos go next to the stats database (the data volume in Docker).
  reportsFile: join(dataDir, 'photo-reports.log'),
});

const mode = FORCED_PUZZLE ? ` (only puzzle: ${FORCED_PUZZLE})` : '';
const signIn = !accounts
  ? 'guests only (no SPLIT_SIGNAL_GOOGLE_CLIENT_ID)'
  : accounts.googleClientId
    ? 'Google sign-in on'
    : 'dev sign-in only';
const payments = billing ? `Paddle ${paddle?.environment}` : 'no payments';
const songs = songIndex.size();
const songSource =
  songs === null ? 'songs from the MusicBrainz API' : `${songs} songs in the local index`;
console.log(
  `Split Signal server on http://localhost:${server.port}${mode}, ${signIn}, ${payments}, ${songSource}`,
);
