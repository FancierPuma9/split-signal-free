import { describe, expect, it } from 'vitest';
import {
  MusicSearch,
  MusicSearchError,
  luceneQuery,
  normalizeQuery,
  searchWords,
  shapeRecordings,
} from './musicbrainz';

const recording = (id: string, title: string, artist: string, date?: string, releases = 1) => ({
  id,
  title,
  ...(date ? { 'first-release-date': date } : {}),
  'artist-credit': [{ name: artist, joinphrase: '' }],
  releases: Array.from({ length: releases }, (_, i) => ({ id: `r${i}` })),
});

describe('shapeRecordings', () => {
  it('merges copies of a song, keeps the earliest year, and ranks by releases', () => {
    const songs = shapeRecordings({
      recordings: [
        recording('cover', 'Yesterday', 'Jazz Beatles', '2000', 1),
        recording('live', 'Yesterday', 'The Beatles', '1976', 40),
        recording('orig', 'Yesterday', 'The Beatles', '1965-08-06', 200),
        recording('nodate', 'Untitled', 'Nobody', undefined, 50),
        {
          id: 'duet',
          title: 'Under Pressure',
          'first-release-date': '1981-10-26',
          'artist-credit': [
            { name: 'Queen', joinphrase: ' & ' },
            { name: 'David Bowie', joinphrase: '' },
          ],
          releases: [{}, {}, {}],
        },
        { id: 7, title: 'Junk' },
      ],
    });
    expect(songs).toEqual([
      { title: 'Yesterday', artist: 'The Beatles', year: 1965, mbid: 'orig' },
      { title: 'Under Pressure', artist: 'Queen & David Bowie', year: 1981, mbid: 'duet' },
      { title: 'Yesterday', artist: 'Jazz Beatles', year: 2000, mbid: 'cover' },
    ]);
    expect(shapeRecordings(null)).toEqual([]);
  });

  it('normalizes text and builds safe Lucene queries', () => {
    expect(normalizeQuery('  Beyoncé — HALO! ')).toBe('beyonce halo');
    expect(searchWords('Don’t Stop (Me) "Now"!')).toEqual(["don't", 'stop', 'me', 'now']);
    expect(luceneQuery({ title: 'Halo', artist: 'Beyoncé' })).toBe(
      'recording:(halo) AND artist:(beyonce)',
    );
    expect(luceneQuery({ artist: 'AC/DC' })).toBe('artist:(ac AND dc)');
    expect(luceneQuery({ title: '  ', artist: '!!' })).toBeNull();
  });
});

describe('MusicSearch', () => {
  const body = { recordings: [recording('a', 'Halo', 'Beyoncé', '2008')] };

  function setup() {
    const calls: string[] = [];
    let now = 1_000_000;
    const fetch = (async (url: string, init?: RequestInit) => {
      calls.push(
        `${decodeURIComponent(url)} ${(init?.headers as Record<string, string>)['User-Agent']}`,
      );
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof globalThis.fetch;
    const search = new MusicSearch({ userAgent: 'Test/1 ( x )', fetch, now: () => now });
    return { search, calls, advance: (ms: number) => (now += ms) };
  }

  it('sends the User-Agent, and caches by normalized query', async () => {
    const { search, calls } = setup();
    expect(await search.search({ title: 'Halo' })).toEqual([
      { title: 'Halo', artist: 'Beyoncé', year: 2008, mbid: 'a' },
    ]);
    await search.search({ title: '  HALO ' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('query=recording:(halo)');
    expect(calls[0]).toContain('Test/1 ( x )');
  });

  it('expires the cache after a day', async () => {
    const { search, calls, advance } = setup();
    await search.search({ artist: 'beyonce' });
    advance(25 * 60 * 60 * 1000);
    await search.search({ artist: 'beyonce' });
    expect(calls).toHaveLength(2);
  });

  it('turns searches away when the queue is full', async () => {
    const fetch = (async () => new Response(JSON.stringify(body))) as typeof globalThis.fetch;
    const search = new MusicSearch({
      userAgent: 'T',
      fetch,
      now: () => 0,
      maxQueue: 1,
      ratePerSecond: 1000,
    });
    const first = search.search({ title: 'one' });
    const second = search.search({ title: 'two' });
    await expect(search.search({ title: 'three' })).rejects.toBeInstanceOf(MusicSearchError);
    await Promise.all([first, second]);
  });

  it('retries a busy MusicBrainz a few times before giving up', async () => {
    const statuses = [503, 503, 200];
    let calls = 0;
    const fetch = (async () => {
      const status = statuses[calls++] ?? 503;
      return new Response(JSON.stringify(body), { status });
    }) as typeof globalThis.fetch;
    const search = new MusicSearch({ userAgent: 'T', fetch, ratePerSecond: 1000, retryDelayMs: 1 });
    expect(await search.search({ title: 'halo' })).toHaveLength(1);
    expect(calls).toBe(3);

    calls = 0;
    statuses.length = 0;
    await expect(search.search({ title: 'other' })).rejects.toMatchObject({ status: 503 });
    expect(calls).toBe(4);
  });
});
