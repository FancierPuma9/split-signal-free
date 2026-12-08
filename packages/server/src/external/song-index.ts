import { createReadStream, existsSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import {
  MAX_SONGS,
  normalizeQuery,
  searchWords,
  type SongQuery,
  type SongResult,
} from './musicbrainz';

/**
 * Mixtape's song search, served from a local SQLite index built out of MusicBrainz's full data
 * export (CC0), so searches are instant and never depend on MusicBrainz's busy API. The export is
 * PostgreSQL tables as tab-separated text; the builder reads six of them:
 *
 *   medium (id, release, ...)                         which release each medium is on
 *   release_country / release_unknown_country         when each release came out
 *   track (id, gid, recording, medium, ...)           which recordings are on which releases
 *   artist_credit (id, name, ...)                     who each recording is credited to
 *   recording (id, gid, name, artist_credit, ...)     the recordings themselves
 *
 * For each recording it counts the releases it's on (how widely it was released, the closest thing
 * to popularity in the data) and finds its earliest release year. Recordings on at least
 * MIN_RELEASES releases are kept and merged by artist and title (a live version, a remaster), and
 * the songs go into a full-text index. deploy/update-song-index.sh rebuilds it every week.
 */

/** Recordings on fewer releases than this are left out (obscure, and most of the data). */
export const MIN_RELEASES = 2;

/** PostgreSQL COPY text: backslash escapes. */
function unescape(value: string): string {
  if (!value.includes('\\')) return value;
  return value.replace(/\\(.)/g, (_, c: string) =>
    c === 't' ? '\t' : c === 'n' ? '\n' : c === 'r' ? '\r' : c,
  );
}

/** Calls fn with the columns of every row of one dump table. */
async function eachRow(file: string, fn: (cols: string[]) => void): Promise<number> {
  const lines = createInterface({
    input: createReadStream(file, { highWaterMark: 1 << 20 }),
    crlfDelay: Infinity,
  });
  let rows = 0;
  for await (const line of lines) {
    if (!line) continue;
    fn(line.split('\t'));
    rows++;
  }
  return rows;
}

/** A typed array indexed by id that grows as bigger ids turn up. */
class IdArray<T extends Uint16Array | Uint32Array> {
  constructor(
    private data: T,
    private readonly make: (size: number) => T,
  ) {}

  get(id: number): number {
    return id < this.data.length ? this.data[id]! : 0;
  }

  set(id: number, value: number): void {
    if (id >= this.data.length) {
      const bigger = this.make(Math.max(id + 1, this.data.length * 2));
      bigger.set(this.data);
      this.data = bigger;
    }
    this.data[id] = value;
  }
}

const u16 = (size: number) => new IdArray(new Uint16Array(size), (n) => new Uint16Array(n));
const u32 = (size: number) => new IdArray(new Uint32Array(size), (n) => new Uint32Array(n));

/** The dump tables the builder needs, by name. */
export const SONG_TABLES = [
  'medium',
  'release_country',
  'release_unknown_country',
  'track',
  'artist_credit',
  'recording',
] as const;

export interface BuildOptions {
  /** Shown in the index's meta table, e.g. the export's date. */
  source?: string;
  minReleases?: number;
  log?: (line: string) => void;
}

/**
 * Builds the index from a directory of extracted dump tables into `outFile`. It writes to a
 * temporary file next to it and renames it into place at the end, so a running server never sees
 * a half-built index.
 */
export async function buildSongIndex(
  tablesDir: string,
  outFile: string,
  options: BuildOptions = {},
): Promise<{ songs: number; recordings: number }> {
  const log = options.log ?? (() => {});
  const minReleases = options.minReleases ?? MIN_RELEASES;
  for (const table of SONG_TABLES) {
    if (!existsSync(join(tablesDir, table))) throw new Error(`Missing dump table: ${table}`);
  }
  const year = (v: string | undefined) => {
    const n = Number(v);
    return v && v !== '\\N' && Number.isInteger(n) && n > 1000 && n < 3000 ? n : 0;
  };

  // Which release each medium is on.
  const mediumRelease = u32(1 << 20);
  let rows = await eachRow(join(tablesDir, 'medium'), (c) =>
    mediumRelease.set(Number(c[0]), Number(c[1])),
  );
  log(`medium: ${rows} rows`);

  // Each release's earliest date, wherever it came out.
  const releaseYear = u16(1 << 20);
  const earliest = (release: number, y: number) => {
    const known = releaseYear.get(release);
    if (y && (!known || y < known)) releaseYear.set(release, y);
  };
  rows = await eachRow(join(tablesDir, 'release_country'), (c) =>
    earliest(Number(c[0]), year(c[2])),
  );
  rows += await eachRow(join(tablesDir, 'release_unknown_country'), (c) =>
    earliest(Number(c[0]), year(c[1])),
  );
  log(`release dates: ${rows} rows`);

  // Every track: count the recording's releases and keep its earliest year.
  const recordingReleases = u16(1 << 22);
  const recordingYear = u16(1 << 22);
  rows = await eachRow(join(tablesDir, 'track'), (c) => {
    const recording = Number(c[2]);
    const release = mediumRelease.get(Number(c[3]));
    recordingReleases.set(recording, Math.min(65_535, recordingReleases.get(recording) + 1));
    const y = releaseYear.get(release);
    const known = recordingYear.get(recording);
    if (y && (!known || y < known)) recordingYear.set(recording, y);
  });
  log(`track: ${rows} rows`);

  const tmp = `${outFile}.building`;
  rmSync(tmp, { force: true });
  const db = new DatabaseSync(tmp);
  db.exec(`
    PRAGMA journal_mode = OFF;
    PRAGMA synchronous = OFF;
    CREATE TABLE credit (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE rec (key TEXT NOT NULL, title TEXT NOT NULL, artist TEXT NOT NULL,
      year INTEGER NOT NULL, releases INTEGER NOT NULL, mbid TEXT NOT NULL);
  `);

  db.exec('BEGIN');
  const addCredit = db.prepare('INSERT OR REPLACE INTO credit (id, name) VALUES (?, ?)');
  rows = await eachRow(join(tablesDir, 'artist_credit'), (c) =>
    addCredit.run(Number(c[0]), unescape(c[1] ?? '')),
  );
  db.exec('COMMIT');
  log(`artist_credit: ${rows} rows`);

  db.exec('BEGIN');
  const creditName = db.prepare('SELECT name FROM credit WHERE id = ?');
  const addRecording = db.prepare(
    'INSERT INTO rec (key, title, artist, year, releases, mbid) VALUES (?, ?, ?, ?, ?, ?)',
  );
  let kept = 0;
  rows = await eachRow(join(tablesDir, 'recording'), (c) => {
    const id = Number(c[0]);
    const releases = recordingReleases.get(id);
    const y = recordingYear.get(id);
    // Music videos are copies of songs; recordings nobody dated can't give a year.
    if (releases < minReleases || !y || c[8] === 't') return;
    const title = unescape(c[2] ?? '').trim();
    const artist = (creditName.get(Number(c[3])) as { name?: string } | undefined)?.name?.trim();
    if (!title || !artist) return;
    const key = `${normalizeQuery(artist)}|${normalizeQuery(title)}`;
    addRecording.run(key, title, artist, y, releases, c[1] ?? '');
    kept++;
  });
  db.exec('COMMIT');
  log(`recording: ${rows} rows, ${kept} kept`);

  // One song per artist and title: the most-released recording's spelling and id, the earliest
  // year of any copy, and the releases of every copy added up.
  db.exec(`
    CREATE INDEX rec_key ON rec (key, releases);
    CREATE TABLE songs (id INTEGER PRIMARY KEY, title TEXT NOT NULL, artist TEXT NOT NULL,
      year INTEGER NOT NULL, releases INTEGER NOT NULL, mbid TEXT NOT NULL);
    INSERT INTO songs (title, artist, mbid, year, releases)
      SELECT title, artist, mbid,
        (SELECT min(year) FROM rec r2 WHERE r2.key = r.key),
        (SELECT sum(releases) FROM rec r3 WHERE r3.key = r.key)
      FROM (SELECT key, title, artist, mbid, max(releases) FROM rec GROUP BY key) r;
    DROP TABLE rec;
    DROP TABLE credit;
    CREATE INDEX songs_releases ON songs (releases);
    CREATE VIRTUAL TABLE song_search USING fts5(title, artist, content = 'songs',
      content_rowid = 'id', tokenize = "unicode61 remove_diacritics 2");
    INSERT INTO song_search (song_search) VALUES ('rebuild');
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  const songs = Number((db.prepare('SELECT count(*) AS n FROM songs').get() as { n: number }).n);
  const setMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
  setMeta.run('source', options.source ?? '');
  setMeta.run('songs', String(songs));
  db.exec('VACUUM');
  db.close();
  renameSync(tmp, outFile);
  log(`songs: ${songs}`);
  return { songs, recordings: kept };
}

/** An FTS5 query for a title and/or artist: every word must match, the last one as a prefix. */
export function ftsQuery(query: SongQuery): string | null {
  const field = (column: string, text: string | undefined) => {
    const words = searchWords(text ?? '').filter((w) => w.replace(/'/g, '').length >= 2);
    return words.map((w, i) => `${column}:"${w}"${i === words.length - 1 ? '*' : ''}`);
  };
  const parts = [...field('title', query.title), ...field('artist', query.artist)];
  return parts.length > 0 ? parts.join(' AND ') : null;
}

/**
 * The built index, opened read-only. It notices a rebuilt file (checking at most every
 * `recheckMs`) and reopens it, and answers null when there is no index, so the caller falls back
 * to MusicBrainz's API.
 */
export class SongIndex {
  private db: DatabaseSync | null = null;
  private openedMtime = 0;
  private checkedAt = -Infinity;

  constructor(
    readonly path: string,
    private readonly recheckMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** How many songs the index has, or null if there isn't one. */
  size(): number | null {
    const db = this.current();
    if (!db) return null;
    return Number((db.prepare('SELECT count(*) AS n FROM songs').get() as { n: number }).n);
  }

  search(query: SongQuery): SongResult[] | null {
    const db = this.current();
    if (!db) return null;
    const match = ftsQuery(query);
    if (!match) return [];
    return db
      .prepare(
        `SELECT s.title, s.artist, s.year, s.mbid FROM song_search
         JOIN songs s ON s.id = song_search.rowid
         WHERE song_search MATCH ? ORDER BY s.releases DESC LIMIT ?`,
      )
      .all(match, MAX_SONGS)
      .map((row) => {
        const r = row as { title: string; artist: string; year: number; mbid: string };
        return { title: r.title, artist: r.artist, year: Number(r.year), mbid: r.mbid };
      });
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }

  private current(): DatabaseSync | null {
    const now = this.now();
    if (now - this.checkedAt < this.recheckMs) return this.db;
    this.checkedAt = now;
    let mtime: number;
    try {
      mtime = statSync(this.path).mtimeMs;
    } catch {
      this.close();
      return null;
    }
    if (this.db && mtime === this.openedMtime) return this.db;
    this.close();
    try {
      this.db = new DatabaseSync(this.path, { readOnly: true });
      this.openedMtime = mtime;
    } catch (error) {
      console.error('Could not open the song index', error);
      this.db = null;
    }
    return this.db;
  }
}
