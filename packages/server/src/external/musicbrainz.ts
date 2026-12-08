/**
 * Song search over MusicBrainz (https://musicbrainz.org), for Mixtape. Its core data is CC0 and the
 * API has no terms beyond a rate limit (about one request a second per IP) and a User-Agent that
 * names the app and a contact. Every search goes through here: one request a second at most, a
 * 24-hour cache keyed on the normalized query, retries when MusicBrainz says it's busy, and a short
 * queue that turns searches away rather than letting them pile up.
 *
 * MusicBrainz has no popularity ranking, and a title alone matches thousands of covers, so a
 * search takes a title and/or an artist, asks for 100 recordings, merges the copies of each song
 * (live versions, reissues) and ranks songs by how many releases they appear on.
 *
 * The scale path is a local index built from the CC0 data dumps (docs/PUZZLES_BATCH4.md, D7).
 */
export interface SongResult {
  title: string;
  artist: string;
  /** The earliest first-release year among the song's recordings. */
  year: number;
  /** One of the song's recordings (the earliest). */
  mbid: string;
}

export interface SongQuery {
  title?: string;
  artist?: string;
}

export interface MusicSearchOptions {
  /** e.g. 'SplitSignal/1.0 ( https://example.com/contact )'. */
  userAgent: string;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  /** Requests per second (MusicBrainz asks for at most one). */
  ratePerSecond?: number;
  cacheMs?: number;
  /** Searches waiting for a turn before new ones are turned away. */
  maxQueue?: number;
  /** Extra tries after a 503 from MusicBrainz, and the pause before the first (it grows). */
  retries?: number;
  retryDelayMs?: number;
  baseUrl?: string;
  /**
   * A local index to answer from first (see song-index.ts); its search returns null when it has
   * no index, and then MusicBrainz's API is used.
   */
  local?: { search(query: SongQuery): SongResult[] | null };
}

const DAY = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 5000;
/** Songs returned per search. */
export const MAX_SONGS = 25;
const COMBINING_MARKS = /[̀-ͯ]/g;

/** The form songs are compared in: lower case, letters and digits only. */
export function normalizeQuery(text: string): string {
  return text
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Search words for MusicBrainz: like normalizeQuery, but apostrophes stay inside words, since its
 * index has "don't" and not "dont". Nothing else Lucene treats as special survives.
 */
export function searchWords(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .split(/[^a-z0-9']+/)
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter((w) => w.length > 0)
    .slice(0, 8);
}

/** The Lucene query for a search, or null if there's nothing to search for. */
export function luceneQuery(query: SongQuery): string | null {
  const parts: string[] = [];
  const title = searchWords(query.title ?? '');
  const artist = searchWords(query.artist ?? '');
  if (title.length > 0) parts.push(`recording:(${title.join(' AND ')})`);
  if (artist.length > 0) parts.push(`artist:(${artist.join(' AND ')})`);
  return parts.length > 0 ? parts.join(' AND ') : null;
}

interface MbRecording {
  id?: unknown;
  title?: unknown;
  'first-release-date'?: unknown;
  'artist-credit'?: Array<{ name?: unknown; joinphrase?: unknown }>;
  releases?: unknown[];
}

/**
 * Turns a MusicBrainz recording search into songs: copies of the same song merged (earliest year
 * and recording kept), undated songs dropped, the most-released first.
 */
export function shapeRecordings(body: unknown): SongResult[] {
  const recordings = (body as { recordings?: unknown } | null)?.recordings;
  if (!Array.isArray(recordings)) return [];
  const byKey = new Map<string, { song: SongResult | null; releases: number; order: number }>();
  for (const r of recordings as MbRecording[]) {
    if (typeof r.id !== 'string' || typeof r.title !== 'string' || !r.title.trim()) continue;
    const artist = (r['artist-credit'] ?? [])
      .map((c) => {
        const name = typeof c.name === 'string' ? c.name : '';
        return `${name}${typeof c.joinphrase === 'string' ? c.joinphrase : ''}`;
      })
      .join('')
      .trim();
    if (!artist) continue;
    const key = `${normalizeQuery(artist)}|${normalizeQuery(r.title)}`;
    const entry = byKey.get(key) ?? { song: null, releases: 0, order: byKey.size };
    entry.releases += Array.isArray(r.releases) ? r.releases.length : 0;
    const date = typeof r['first-release-date'] === 'string' ? r['first-release-date'] : '';
    const year = Number(date.slice(0, 4));
    if (Number.isInteger(year) && year >= 1000 && (!entry.song || year < entry.song.year)) {
      entry.song = { title: r.title.trim(), artist, year, mbid: r.id };
    }
    byKey.set(key, entry);
  }
  return [...byKey.values()]
    .filter((e): e is { song: SongResult; releases: number; order: number } => e.song !== null)
    .sort((a, b) => b.releases - a.releases || a.order - b.order)
    .slice(0, MAX_SONGS)
    .map((e) => e.song);
}

export class MusicSearchError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export class MusicSearch {
  private readonly o: Required<Omit<MusicSearchOptions, 'fetch' | 'now' | 'local'>> & {
    fetch: typeof globalThis.fetch;
    now: () => number;
    local?: MusicSearchOptions['local'];
  };
  private readonly cache = new Map<string, { at: number; songs: SongResult[] }>();
  /** Searches already running, so the same query twice shares one request. */
  private readonly inFlight = new Map<string, Promise<SongResult[]>>();
  private nextSlot = 0;
  private waiting = 0;

  constructor(options: MusicSearchOptions) {
    this.o = {
      ratePerSecond: 1,
      cacheMs: DAY,
      maxQueue: 8,
      retries: 3,
      retryDelayMs: 1200,
      baseUrl: 'https://musicbrainz.org/ws/2',
      fetch: globalThis.fetch.bind(globalThis),
      now: Date.now,
      ...options,
    };
  }

  /** Songs matching a title and/or artist. Throws MusicSearchError when busy or failing. */
  async search(query: SongQuery): Promise<SongResult[]> {
    const local = this.o.local?.search(query);
    if (local) return local;
    const lucene = luceneQuery(query);
    if (!lucene) return [];
    const cached = this.cache.get(lucene);
    if (cached && this.o.now() - cached.at < this.o.cacheMs) return cached.songs;
    const running = this.inFlight.get(lucene);
    if (running) return running;
    if (this.waiting >= this.o.maxQueue) {
      throw new MusicSearchError('Song search is busy, try again in a moment', 503);
    }
    const promise = this.fetchSongs(lucene).finally(() => this.inFlight.delete(lucene));
    this.inFlight.set(lucene, promise);
    return promise;
  }

  private async fetchSongs(lucene: string): Promise<SongResult[]> {
    // MusicBrainz answers 503 when it's over its global limit, which happens in bursts: try a
    // few times, each in its own slot of the schedule, before giving up.
    for (let attempt = 0; ; attempt++) {
      await this.waitForSlot(attempt === 0 ? 0 : this.o.retryDelayMs * attempt);
      const response = await this.request(lucene);
      if (response.status === 503) {
        if (attempt < this.o.retries) continue;
        throw new MusicSearchError('Song search is busy, try again in a moment', 503);
      }
      if (!response.ok) throw new MusicSearchError('The song database had a problem', 502);
      const songs = shapeRecordings(await response.json());
      if (this.cache.size >= MAX_CACHE_ENTRIES) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
      }
      this.cache.set(lucene, { at: this.o.now(), songs });
      return songs;
    }
  }

  /** Waits for the next free slot in the schedule, at least delayMs from now. */
  private async waitForSlot(delayMs: number): Promise<void> {
    const now = this.o.now();
    const slot = Math.max(now + delayMs, this.nextSlot);
    this.nextSlot = slot + 1000 / this.o.ratePerSecond;
    this.waiting++;
    try {
      if (slot > now) await new Promise((resolve) => setTimeout(resolve, slot - now));
    } finally {
      this.waiting--;
    }
  }

  private async request(lucene: string): Promise<Response> {
    const url = `${this.o.baseUrl}/recording?query=${encodeURIComponent(lucene)}&fmt=json&limit=100`;
    try {
      return await this.o.fetch(url, {
        headers: { 'User-Agent': this.o.userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new MusicSearchError("Couldn't reach the song database", 502);
    }
  }
}
