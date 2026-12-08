import { plainText } from './credit-items';

/**
 * Wikimedia Commons photos near a point on the map, for Geo Picture. Runs in the browser: the API
 * needs no key, allows cross-origin requests with origin=*, and spreads the load across players.
 * Only raster photos at least 200 px wide under licenses that allow reuse with attribution (CC0,
 * public domain, CC BY, CC BY-SA) are kept. Titles and descriptions are never kept: they'd give
 * the game away.
 */
export interface CommonsPhoto {
  /** Full-size file, on upload.wikimedia.org. */
  fileUrl: string;
  /** About 640 px wide, on upload.wikimedia.org or thumb.wikimedia.org. */
  thumbUrl: string;
  /** The file's page on commons.wikimedia.org (for credits and reports). */
  pageUrl: string;
  artist: string;
  license: string;
  licenseUrl: string;
  lat: number;
  lon: number;
}

const API = 'https://commons.wikimedia.org/w/api.php';
/** Commons geosearch's own limit. */
export const MAX_RADIUS_M = 10_000;
const MIN_WIDTH = 200;
const RASTER = /^image\/(jpeg|png|webp)$/;
const FREE_LICENSE = /^(cc0|public domain|pd\b|pd-|cc by(-sa)? \d)/i;

/** Distance between two points in meters. */
export function distanceM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

interface ApiPage {
  title?: string;
  coordinates?: Array<{ lat?: number; lon?: number }>;
  imageinfo?: Array<{
    url?: string;
    thumburl?: string;
    descriptionurl?: string;
    width?: number;
    mime?: string;
    extmetadata?: Record<string, { value?: string } | undefined>;
  }>;
}

/** Turns a geosearch-generator response into usable photos, nearest first. */
export function shapePhotos(body: unknown, lat: number, lon: number): CommonsPhoto[] {
  const pages = (body as { query?: { pages?: Record<string, ApiPage> } } | null)?.query?.pages;
  if (!pages) return [];
  const photos: Array<CommonsPhoto & { dist: number }> = [];
  for (const page of Object.values(pages)) {
    const info = page.imageinfo?.[0];
    const where = page.coordinates?.[0];
    if (!info?.url || !info.thumburl || !info.descriptionurl) continue;
    if (!RASTER.test(info.mime ?? '') || (info.width ?? 0) < MIN_WIDTH) continue;
    const meta = info.extmetadata ?? {};
    const license = plainText(meta.LicenseShortName?.value ?? '');
    if (!FREE_LICENSE.test(license)) continue;
    const fileUrl = mediaUrl(info.url);
    const thumbUrl = mediaUrl(info.thumburl);
    if (!fileUrl || !thumbUrl) continue;
    const pLat = where?.lat ?? lat;
    const pLon = where?.lon ?? lon;
    photos.push({
      fileUrl,
      thumbUrl,
      pageUrl: info.descriptionurl,
      artist: plainText(meta.Artist?.value ?? '').slice(0, 200) || 'Unknown author',
      license,
      licenseUrl: meta.LicenseUrl?.value ?? '',
      lat: pLat,
      lon: pLon,
      dist: distanceM(lat, lon, pLat, pLon),
    });
  }
  return photos.sort((a, b) => a.dist - b.dist).map(({ dist: _, ...photo }) => photo);
}

const MEDIA_HOSTS = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);

/** A Wikimedia media URL without its tracking query string, or null if it's anything else. */
export function mediaUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || !MEDIA_HOSTS.has(parsed.hostname)) return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  return `https://${parsed.hostname}${parsed.pathname}`;
}

/** Whether a URL is a clean Wikimedia media URL (no query string). */
export function isUploadUrl(url: string): boolean {
  return mediaUrl(url) === url;
}

export function isCommonsPage(url: string): boolean {
  return /^https:\/\/commons\.wikimedia\.org\/wiki\/File:[^\s"'<>]+$/.test(url);
}

/** Photos within radiusM of a point (at most 30), nearest first. */
export async function photosNear(
  lat: number,
  lon: number,
  radiusM: number,
  signal?: AbortSignal,
): Promise<CommonsPhoto[]> {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    generator: 'geosearch',
    ggscoord: `${lat.toFixed(5)}|${lon.toFixed(5)}`,
    ggsradius: String(Math.round(Math.min(MAX_RADIUS_M, Math.max(10, radiusM)))),
    ggsnamespace: '6',
    ggslimit: '30',
    prop: 'imageinfo|coordinates',
    iiprop: 'url|extmetadata|size|mime',
    iiurlwidth: '640',
    iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl',
  });
  const response = await fetch(`${API}?${params}`, { signal });
  if (!response.ok) throw new Error(`Commons answered ${response.status}`);
  return shapePhotos(await response.json(), lat, lon);
}

/** Categories that keep a photo out of the game, checked before anything is sent. */
const DENY_CATEGORY =
  /nud(e|ity)|naked|sex|porn|erotic|genital|penis|vagina|vulva|breast|topless|nipple|corpse|dead bod|gore|execution|lynching|suicide|wound/i;

/** Whether a file's categories are clear of the denylist. Network errors count as not clear. */
export async function photoAllowed(pageUrl: string, signal?: AbortSignal): Promise<boolean> {
  const title = decodeURIComponent(pageUrl.split('/wiki/')[1] ?? '');
  if (!title.startsWith('File:')) return false;
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    prop: 'categories',
    titles: title,
    cllimit: '100',
  });
  try {
    const response = await fetch(`${API}?${params}`, { signal });
    if (!response.ok) return false;
    const body = (await response.json()) as {
      query?: { pages?: Record<string, { categories?: Array<{ title?: string }> }> };
    };
    const categories = Object.values(body.query?.pages ?? {}).flatMap(
      (p) => p.categories?.map((c) => c.title ?? '') ?? [],
    );
    return !categories.some((c) => DENY_CATEGORY.test(c));
  } catch {
    return false;
  }
}
