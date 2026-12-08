import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MusicSearch } from './musicbrainz';
import { SongIndex, buildSongIndex, ftsQuery } from './song-index';

const dirs: string[] = [];
const indexes: SongIndex[] = [];
afterEach(() => {
  // Close first: Windows won't delete a file that's open.
  for (const index of indexes.splice(0)) index.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function open(path: string, recheckMs?: number, now?: () => number): SongIndex {
  const index = new SongIndex(path, recheckMs, now);
  indexes.push(index);
  return index;
}

const tsv = (rows: Array<Array<string | number>>) =>
  rows.map((r) => r.map(String).join('\t')).join('\n') + '\n';

/**
 * A tiny dump: releases from 1965, 1976 and 2016 and one undated. The Beatles' Yesterday is two
 * recordings (the 1965 original and a later remaster), there's a cover, a song nobody dated, a
 * music video, and a song on only one release.
 */
function writeDump(): string {
  const dir = mkdtempSync(join(tmpdir(), 'songs-'));
  dirs.push(dir);
  const uuid = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
  writeFileSync(
    join(dir, 'medium'),
    tsv([
      [1, 10, 1, '\\N', '', 0, '2020-01-01', 1, uuid(1)],
      [2, 11, 1, '\\N', '', 0, '2020-01-01', 1, uuid(2)],
      [3, 12, 1, '\\N', '', 0, '2020-01-01', 1, uuid(3)],
      [4, 13, 1, '\\N', '', 0, '2020-01-01', 1, uuid(4)],
    ]),
  );
  writeFileSync(
    join(dir, 'release_country'),
    tsv([
      [10, 222, 1965, 8, 6],
      [10, 81, 1966, '\\N', '\\N'],
      [11, 222, 1976, '\\N', '\\N'],
    ]),
  );
  writeFileSync(join(dir, 'release_unknown_country'), tsv([[12, 2016, '\\N', '\\N']]));
  // track: id, gid, recording, medium, ...
  writeFileSync(
    join(dir, 'track'),
    tsv([
      [1, uuid(101), 100, 1, 1, '1', 'Yesterday', 1, 125000, 0, '2020-01-01', 'f'],
      [13, uuid(113), 100, 4, 3, '3', 'Yesterday', 1, 125000, 0, '2020-01-01', 'f'],
      [2, uuid(102), 101, 2, 1, '1', 'Yesterday', 1, 125000, 0, '2020-01-01', 'f'],
      [3, uuid(103), 101, 3, 1, '1', 'Yesterday', 1, 125000, 0, '2020-01-01', 'f'],
      [4, uuid(104), 102, 3, 2, '2', 'Yesterday', 2, 125000, 0, '2020-01-01', 'f'],
      [5, uuid(105), 102, 2, 2, '2', 'Yesterday', 2, 125000, 0, '2020-01-01', 'f'],
      [6, uuid(106), 103, 4, 1, '1', 'Undated', 1, 125000, 0, '2020-01-01', 'f'],
      [7, uuid(107), 103, 4, 2, '2', 'Undated', 1, 125000, 0, '2020-01-01', 'f'],
      [8, uuid(108), 104, 1, 3, '3', 'Video', 1, 125000, 0, '2020-01-01', 'f'],
      [9, uuid(109), 104, 2, 3, '3', 'Video', 1, 125000, 0, '2020-01-01', 'f'],
      [10, uuid(110), 105, 1, 4, '4', 'Don’t Stop', 3, 125000, 0, '2020-01-01', 'f'],
      [11, uuid(111), 105, 2, 4, '4', 'Don’t Stop', 3, 125000, 0, '2020-01-01', 'f'],
      [12, uuid(112), 106, 1, 5, '5', 'Once', 1, 125000, 0, '2020-01-01', 'f'],
    ]),
  );
  writeFileSync(
    join(dir, 'artist_credit'),
    tsv([
      [1, 'The Beatles', 1, 10, '2020-01-01', 0, uuid(201)],
      [2, 'Jazz Beatles', 1, 2, '2020-01-01', 0, uuid(202)],
      [3, 'Queen \\\\ Friends', 1, 2, '2020-01-01', 0, uuid(203)],
    ]),
  );
  // recording: id, gid, name, artist_credit, length, comment, edits_pending, last_updated, video
  writeFileSync(
    join(dir, 'recording'),
    tsv([
      [100, uuid(300), 'Yesterday', 1, 125000, '', 0, '2020-01-01', 'f'],
      [101, uuid(301), 'Yesterday', 1, 125000, 'remaster', 0, '2020-01-01', 'f'],
      [102, uuid(302), 'Yesterday', 2, 125000, '', 0, '2020-01-01', 'f'],
      [103, uuid(303), 'Undated', 1, 125000, '', 0, '2020-01-01', 'f'],
      [104, uuid(304), 'Video', 1, 125000, '', 0, '2020-01-01', 't'],
      [105, uuid(305), 'Don’t Stop', 3, 125000, '', 0, '2020-01-01', 'f'],
      [106, uuid(306), 'Once', 1, 125000, '', 0, '2020-01-01', 'f'],
    ]),
  );
  return dir;
}

describe('song index', () => {
  it('builds one song per artist and title, with the earliest year, from widely released recordings', async () => {
    const dir = writeDump();
    const out = join(dir, 'songs.db');
    const result = await buildSongIndex(dir, out, { source: 'test' });
    // Yesterday (two recordings merged), the Jazz Beatles cover, and Don't Stop.
    expect(result).toEqual({ songs: 3, recordings: 4 });
    const index = open(out);
    expect(index.size()).toBe(3);
    const songs = index.search({ title: 'yesterday' })!;
    // Most releases first; the merged Beatles song keeps 1965 from its earliest copy.
    expect(songs).toEqual([
      {
        title: 'Yesterday',
        artist: 'The Beatles',
        year: 1965,
        mbid: expect.stringMatching(/^0000030[01]/),
      },
      {
        title: 'Yesterday',
        artist: 'Jazz Beatles',
        year: 1976,
        mbid: expect.stringMatching(/^00000302/),
      },
    ]);
  });

  it('searches by artist, prefixes, accents and apostrophes, and unescapes names', async () => {
    const dir = writeDump();
    const out = join(dir, 'songs.db');
    await buildSongIndex(dir, out);
    const index = open(out);
    expect(index.search({ artist: 'beatl' })!.map((s) => s.artist)).toEqual([
      'The Beatles',
      'Jazz Beatles',
    ]);
    expect(index.search({ title: "don't st", artist: 'queen' })).toEqual([
      expect.objectContaining({ title: 'Don’t Stop', artist: 'Queen \\ Friends' }),
    ]);
    expect(index.search({ title: 'once' })).toEqual([]);
    expect(index.search({ title: 'a' })).toEqual([]);
  });

  it('builds query strings that every word must match, the last as a prefix', () => {
    expect(ftsQuery({ title: 'Yesterday', artist: 'The Beatles' })).toBe(
      'title:"yesterday"* AND artist:"the" AND artist:"beatles"*',
    );
    expect(ftsQuery({ title: 'a' })).toBeNull();
  });

  // Windows can't rename over a file that's open; the server runs on Linux, which can.
  it.skipIf(process.platform === 'win32')(
    'answers null without an index, and picks up a rebuilt one',
    async () => {
      const dir = writeDump();
      const out = join(dir, 'songs.db');
      let now = 0;
      const index = open(out, 1000, () => now);
      expect(index.search({ title: 'yesterday' })).toBeNull();
      await buildSongIndex(dir, out);
      expect(index.search({ title: 'yesterday' })).toBeNull(); // not rechecked yet
      now += 1000;
      expect(index.search({ title: 'yesterday' })).toHaveLength(2);
      // A rebuild with a stricter cut (no recording here is on three releases) replaces the file;
      // the index reopens it and finds nothing.
      await buildSongIndex(dir, out, { minReleases: 3 });
      utimesSync(out, new Date(), new Date(Date.now() + 5000));
      now += 1000;
      expect(index.search({ title: 'yesterday' })).toEqual([]);
    },
  );

  it('answers null without an index', () => {
    const dir = writeDump();
    expect(open(join(dir, 'missing.db')).search({ title: 'yesterday' })).toBeNull();
  });

  it('lets MusicSearch answer from the index before calling MusicBrainz', async () => {
    const dir = writeDump();
    const out = join(dir, 'songs.db');
    await buildSongIndex(dir, out);
    const index = open(out);
    let calls = 0;
    const fetch = (async () => {
      calls++;
      return new Response('{}');
    }) as typeof globalThis.fetch;
    const search = new MusicSearch({ userAgent: 'T', fetch, local: index });
    expect(await search.search({ title: 'yesterday', artist: 'beatles' })).toHaveLength(2);
    expect(calls).toBe(0);
  });
});
