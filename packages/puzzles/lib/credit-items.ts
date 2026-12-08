/**
 * Third-party content used in a round, for <Credits>. Openly licensed material is how the game
 * avoids paid APIs, and attribution is the price: every puzzle that shows Commons photos, a map or
 * a sound pack lists them on its reveal screen.
 */
export type CreditItem =
  | {
      kind: 'photo';
      thumbUrl: string;
      /** The file's page on Wikimedia Commons. */
      pageUrl: string;
      artist: string;
      license: string;
      licenseUrl?: string;
    }
  | { kind: 'map' }
  | { kind: 'sound'; name: string; author: string; license: string; sourceUrl?: string }
  | { kind: 'data'; name: string; license: string; url: string };

/** Commons metadata comes as HTML; credits only ever show its text. */
export function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}
