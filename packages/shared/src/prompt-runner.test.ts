import { describe, expect, it } from 'vitest';
import {
  addClockPenalty,
  advancePrompt,
  attachToPrompt,
  currentPrompt,
  normalizeWord,
  promptScore,
  sameWord,
  startPrompts,
} from './prompt-runner';
import { createRng } from './rng';

const POOL = ['cold', 'wedding', 'rush hour', 'monster', 'breakfast'];

describe('prompt runner', () => {
  it('walks a seeded order, the same for every team given the same seed', () => {
    const a = startPrompts(POOL.length, createRng('s'));
    const b = startPrompts(POOL.length, createRng('s'));
    expect(a.order).toEqual(b.order);
    expect([...a.order].sort()).toEqual([0, 1, 2, 3, 4]);
    expect(startPrompts(POOL.length, createRng('other')).order).not.toEqual(a.order);
  });

  it('scores solves, throws away misses, and clears attachments either way', () => {
    let runner = startPrompts<string>(POOL.length, createRng('s'));
    const first = currentPrompt(runner, POOL);
    runner = attachToPrompt(runner, 'photo-1');
    runner = attachToPrompt(runner, 'photo-2');
    expect(runner.attachments).toEqual(['photo-1', 'photo-2']);
    runner = advancePrompt(runner, { solved: true, atMs: 4000 });
    expect(runner).toMatchObject({ solved: 1, missed: 0, lastSolveMs: 4000, attachments: [] });
    expect(currentPrompt(runner, POOL)).not.toBe(first);
    runner = advancePrompt(attachToPrompt(runner, 'x'), { solved: false, atMs: 9000 });
    expect(runner).toMatchObject({ solved: 1, missed: 1, lastSolveMs: 4000, attachments: [] });
  });

  it('wraps round when the pool runs out', () => {
    let runner = startPrompts(2, createRng('s'));
    const seen = [];
    for (let i = 0; i < 4; i++) {
      seen.push(currentPrompt(runner, ['a', 'b']));
      runner = advancePrompt(runner, { solved: false, atMs: i });
    }
    expect(seen.slice(2)).toEqual(seen.slice(0, 2));
  });

  it('adds clock penalties and ranks earlier last solves higher', () => {
    let runner = addClockPenalty(startPrompts(3, createRng('s')), 10_000);
    runner = addClockPenalty(runner, 10_000);
    expect(runner.clockPenaltyMs).toBe(20_000);
    const early = advancePrompt(runner, { solved: true, atMs: 1000 });
    const late = advancePrompt(runner, { solved: true, atMs: 2000 });
    expect(promptScore(early, 60_000).points).toBe(1);
    expect(promptScore(early, 60_000).tiebreak).toBeGreaterThan(promptScore(late, 60_000).tiebreak);
    expect(promptScore(runner, 60_000)).toEqual({ points: 0, tiebreak: 0 });
  });

  it('normalizes words for comparison', () => {
    expect(normalizeWord('  Rush-Hour! ')).toBe('rush hour');
    expect(normalizeWord('Café')).toBe('cafe');
    expect(normalizeWord("Don't")).toBe('dont');
    expect(sameWord('RUSH  hour', 'rush hour')).toBe(true);
    expect(sameWord('rush', 'rush hour')).toBe(false);
  });
});
