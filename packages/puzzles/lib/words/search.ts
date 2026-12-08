import { normalizeWord } from '@split-signal/shared';

/** Characters typed before any suggestion shows. */
export const MIN_QUERY = 3;
/** Most suggestions shown at once. */
export const MAX_SUGGESTIONS = 8;

/**
 * The guess list for a puzzle: its prompts plus filler, one entry per normalized word, sorted.
 * Prompts win when both lists have a word, so the answer is always spelled the prompt's way.
 */
export function buildWordList(prompts: readonly string[], filler: readonly string[]): string[] {
  const byKey = new Map<string, string>();
  for (const word of [...prompts, ...filler]) {
    const key = normalizeWord(word);
    if (key && !byKey.has(key)) byKey.set(key, word);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

/**
 * Suggestions for what's typed so far: nothing under MIN_QUERY characters, then words that start
 * with it (or have a word that does), then words that contain it, at most MAX_SUGGESTIONS.
 */
export function suggestWords(words: readonly string[], query: string): string[] {
  const q = normalizeWord(query);
  if (q.length < MIN_QUERY) return [];
  const prefix: string[] = [];
  const inner: string[] = [];
  for (const word of words) {
    const key = normalizeWord(word);
    if (key.startsWith(q) || key.split(' ').some((part) => part.startsWith(q))) prefix.push(word);
    else if (key.includes(q)) inner.push(word);
  }
  const byLength = (a: string, b: string) => a.length - b.length || a.localeCompare(b);
  return [...prefix.sort(byLength), ...inner.sort(byLength)].slice(0, MAX_SUGGESTIONS);
}
