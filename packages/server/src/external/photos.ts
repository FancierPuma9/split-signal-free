import { randomBytes } from 'node:crypto';

/**
 * Commons photos for Geo Picture's Guesser, behind tokens. A Commons URL ends in the file's name,
 * which is usually its title ("Eiffel_Tower_at_night.jpg"), so the Guesser's browser must never
 * see it. The Sender's client registers the photo it's about to send and gets a random token;
 * the Guesser loads /api/photos/<token>, which this fetches from Wikimedia and passes through.
 */
export interface PhotoProxyOptions {
  /** Sent to Wikimedia with every fetch, naming the app and a contact. */
  userAgent: string;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  /** How long a token works. */
  ttlMs?: number;
  maxTokens?: number;
}

const HOSTS = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);
export const PHOTO_TOKEN = /^[0-9a-f]{24}$/;
const MAX_BYTES = 4 * 1024 * 1024;

/** A Wikimedia media URL with nothing extra (no query, credentials or port), or null. */
export function cleanMediaUrl(url: unknown): string | null {
  if (typeof url !== 'string' || url.length > 1000) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || !HOSTS.has(parsed.hostname)) return null;
  if (parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash)
    return null;
  return parsed.href;
}

export class PhotoProxy {
  private readonly o: Required<Omit<PhotoProxyOptions, 'fetch' | 'now'>> & {
    fetch: typeof globalThis.fetch;
    now: () => number;
  };
  /** token → url, oldest first. */
  private readonly tokens = new Map<string, { url: string; at: number }>();
  /** url → token, so registering the same photo twice gives the same token. */
  private readonly byUrl = new Map<string, string>();

  constructor(options: PhotoProxyOptions) {
    this.o = {
      ttlMs: 6 * 60 * 60 * 1000,
      maxTokens: 20_000,
      fetch: globalThis.fetch.bind(globalThis),
      now: Date.now,
      ...options,
    };
  }

  /** A token for a Wikimedia media URL, or null if it isn't one. */
  register(url: unknown): string | null {
    const clean = cleanMediaUrl(url);
    if (!clean) return null;
    const known = this.byUrl.get(clean);
    if (known && this.lookup(known)) return known;
    while (this.tokens.size >= this.o.maxTokens) {
      const oldest = this.tokens.keys().next().value;
      if (oldest === undefined) break;
      this.forget(oldest);
    }
    const token = randomBytes(12).toString('hex');
    this.tokens.set(token, { url: clean, at: this.o.now() });
    this.byUrl.set(clean, token);
    return token;
  }

  /** The URL behind a live token. */
  lookup(token: string): string | null {
    const entry = this.tokens.get(token);
    if (!entry) return null;
    if (this.o.now() - entry.at > this.o.ttlMs) {
      this.forget(token);
      return null;
    }
    return entry.url;
  }

  /** The photo's bytes and type, or null if the token is unknown or Wikimedia fails. */
  async fetchPhoto(token: string): Promise<{ type: string; body: Uint8Array } | null> {
    const url = this.lookup(token);
    if (!url) return null;
    try {
      const response = await this.o.fetch(url, {
        headers: { 'User-Agent': this.o.userAgent },
        signal: AbortSignal.timeout(10_000),
      });
      const type = response.headers.get('content-type') ?? '';
      if (!response.ok || !/^image\/(jpeg|png|webp)$/.test(type.split(';')[0]!.trim())) return null;
      const body = new Uint8Array(await response.arrayBuffer());
      return body.length > MAX_BYTES ? null : { type, body };
    } catch {
      return null;
    }
  }

  private forget(token: string): void {
    const entry = this.tokens.get(token);
    this.tokens.delete(token);
    if (entry && this.byUrl.get(entry.url) === token) this.byUrl.delete(entry.url);
  }
}
