import { describe, expect, it } from 'vitest';
import { distanceM, isCommonsPage, isUploadUrl, mediaUrl, shapePhotos } from './commons';
import { plainText } from './credit-items';

const page = (
  n: number,
  overrides: Record<string, unknown> = {},
  meta: Record<string, string> = {},
) => ({
  title: `File:Photo ${n}.jpg`,
  coordinates: [{ lat: 48.8584 + n * 0.001, lon: 2.2945 }],
  imageinfo: [
    {
      url: `https://upload.wikimedia.org/wikipedia/commons/a/ab/Photo_${n}.jpg`,
      thumburl: `https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Photo_${n}.jpg/640px-Photo_${n}.jpg?utm_source=commons`,
      descriptionurl: `https://commons.wikimedia.org/wiki/File:Photo_${n}.jpg`,
      width: 1600,
      mime: 'image/jpeg',
      extmetadata: {
        Artist: { value: meta.artist ?? '<a href="//x">Jane <b>Doe</b></a>' },
        LicenseShortName: { value: meta.license ?? 'CC BY-SA 4.0' },
        LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' },
      },
      ...overrides,
    },
  ],
});

describe('shapePhotos', () => {
  it('keeps freely licensed raster photos, nearest first, with plain-text credits', () => {
    const body = {
      query: {
        pages: {
          3: page(3),
          1: page(1, {}, { license: 'CC0' }),
          2: page(2, {}, { license: 'CC BY-NC 2.0' }),
          4: page(4, { mime: 'image/svg+xml' }),
          5: page(5, { width: 120 }),
          6: page(6, { thumburl: 'https://evil.example/x.jpg' }),
          7: page(7, {}, { license: 'Public domain' }),
        },
      },
    };
    const photos = shapePhotos(body, 48.8584, 2.2945);
    expect(photos.map((p) => p.pageUrl.split(':').at(-1))).toEqual([
      'Photo_1.jpg',
      'Photo_3.jpg',
      'Photo_7.jpg',
    ]);
    expect(photos[0]).toMatchObject({ artist: 'Jane Doe', license: 'CC0' });
    expect(photos[0]).not.toHaveProperty('dist');
    expect(shapePhotos({}, 0, 0)).toEqual([]);
  });

  it('checks hosts and measures distance', () => {
    expect(isUploadUrl('https://upload.wikimedia.org/wikipedia/commons/a/ab/x.jpg')).toBe(true);
    expect(isUploadUrl('http://upload.wikimedia.org/x.jpg')).toBe(false);
    expect(isUploadUrl('https://upload.wikimedia.org.evil.com/x.jpg')).toBe(false);
    expect(isUploadUrl('https://thumb.wikimedia.org/a/b/640px-x.jpg')).toBe(true);
    expect(isUploadUrl('https://thumb.wikimedia.org/x.jpg?utm_source=x')).toBe(false);
    expect(mediaUrl('https://thumb.wikimedia.org/x.jpg?utm_source=x')).toBe(
      'https://thumb.wikimedia.org/x.jpg',
    );
    expect(mediaUrl('javascript:alert(1)')).toBeNull();
    expect(isCommonsPage('https://commons.wikimedia.org/wiki/File:X.jpg')).toBe(true);
    expect(isCommonsPage('https://commons.wikimedia.org/wiki/Main_Page')).toBe(false);
    expect(Math.round(distanceM(0, 0, 0, 1) / 1000)).toBe(111);
  });

  it('strips markup from metadata', () => {
    expect(plainText('<span class="x">A&amp;B</span>&nbsp; <i>c</i>')).toBe('A&B c');
  });
});
