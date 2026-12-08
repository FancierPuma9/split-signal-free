import { normalizeWord } from '@split-signal/shared';
import { describe, expect, it } from 'vitest';
import { FILLER_WORDS } from './filler';
import { SCENE_PROMPTS } from './scene-prompts';
import { MAX_SUGGESTIONS, buildWordList, suggestWords } from './search';

describe('word lists', () => {
  it('has hundreds of scene prompts and well over a thousand filler words, none repeated', () => {
    expect(SCENE_PROMPTS.length).toBeGreaterThanOrEqual(300);
    expect(FILLER_WORDS.length).toBeGreaterThanOrEqual(1500);
    const keys = SCENE_PROMPTS.map(normalizeWord);
    expect(new Set(keys).size).toBe(keys.length);
    for (const word of [...SCENE_PROMPTS, ...FILLER_WORDS]) expect(normalizeWord(word)).toBe(word);
  });

  it('merges prompts and filler into one list that holds every prompt', () => {
    const list = buildWordList(SCENE_PROMPTS, FILLER_WORDS);
    for (const prompt of SCENE_PROMPTS) expect(list).toContain(prompt);
    expect(new Set(list).size).toBe(list.length);
  });
});

describe('suggestWords', () => {
  const list = buildWordList(
    ['rush hour', 'cold', 'gold rush'],
    ['rust', 'brush', 'crush', 'cola'],
  );

  it('waits for three characters', () => {
    expect(suggestWords(list, 'ru')).toEqual([]);
    expect(suggestWords(list, 'rus')).toEqual(['rust', 'gold rush', 'rush hour', 'brush', 'crush']);
  });

  it('matches the start of any word before matches inside a word', () => {
    expect(suggestWords(list, 'col')).toEqual(['cola', 'cold']);
    expect(suggestWords(list, 'HOUR')).toEqual(['rush hour']);
  });

  it('shows at most eight', () => {
    const many = Array.from({ length: 20 }, (_, i) => `aaa${String.fromCharCode(97 + i)}`);
    expect(suggestWords(many, 'aaa')).toHaveLength(MAX_SUGGESTIONS);
  });
});
