import { describe, expect, it } from 'vitest';
import { PHOTO_TOKEN, PhotoProxy, cleanMediaUrl } from './photos';

const URL1 = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/X.jpg/640px-X.jpg';

describe('PhotoProxy', () => {
  it('only takes clean Wikimedia media URLs', () => {
    expect(cleanMediaUrl(URL1)).toBe(URL1);
    expect(cleanMediaUrl('https://upload.wikimedia.org/a/b.png')).toBe(
      'https://upload.wikimedia.org/a/b.png',
    );
    expect(cleanMediaUrl(`${URL1}?utm=1`)).toBeNull();
    expect(cleanMediaUrl('https://evil.example/x.jpg')).toBeNull();
    expect(cleanMediaUrl('http://upload.wikimedia.org/x.jpg')).toBeNull();
    expect(cleanMediaUrl('https://user@upload.wikimedia.org/x.jpg')).toBeNull();
    expect(cleanMediaUrl(42)).toBeNull();
  });

  it('hands out one opaque token per photo, which expires', () => {
    let now = 0;
    const proxy = new PhotoProxy({ userAgent: 'T', now: () => now, ttlMs: 1000 });
    const token = proxy.register(URL1)!;
    expect(token).toMatch(PHOTO_TOKEN);
    expect(token).not.toContain('X');
    expect(proxy.register(URL1)).toBe(token);
    expect(proxy.lookup(token)).toBe(URL1);
    expect(proxy.register('https://evil.example/x.jpg')).toBeNull();
    now = 2000;
    expect(proxy.lookup(token)).toBeNull();
    expect(proxy.register(URL1)).not.toBe(token);
  });

  it('serves the image bytes, and nothing that is not an image', async () => {
    const calls: string[] = [];
    let type = 'image/jpeg';
    const fetch = (async (url: string, init?: RequestInit) => {
      calls.push(`${url} ${(init?.headers as Record<string, string>)['User-Agent']}`);
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': type } });
    }) as typeof globalThis.fetch;
    const proxy = new PhotoProxy({ userAgent: 'Test/1', fetch });
    const token = proxy.register(URL1)!;
    expect(await proxy.fetchPhoto(token)).toEqual({
      type: 'image/jpeg',
      body: new Uint8Array([1, 2, 3]),
    });
    expect(calls).toEqual([`${URL1} Test/1`]);
    type = 'text/html';
    expect(await proxy.fetchPhoto(token)).toBeNull();
    expect(await proxy.fetchPhoto('0'.repeat(24))).toBeNull();
  });

  it('forgets the oldest tokens past its cap', () => {
    const proxy = new PhotoProxy({ userAgent: 'T', maxTokens: 2 });
    const a = proxy.register('https://upload.wikimedia.org/a.jpg')!;
    proxy.register('https://upload.wikimedia.org/b.jpg');
    proxy.register('https://upload.wikimedia.org/c.jpg');
    expect(proxy.lookup(a)).toBeNull();
  });
});
