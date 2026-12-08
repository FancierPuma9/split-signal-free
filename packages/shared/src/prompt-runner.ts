import type { Rng } from './rng';

/**
 * A run of prompts against the round clock: a seeded order through a pool, one prompt at a time.
 * A right answer scores and deals the next prompt; a wrong one deals the next prompt with no
 * point, so a deliberate miss doubles as a skip that costs the time already spent. Whatever the
 * sender attached for the current prompt (photos, songs) is cleared when it moves on.
 *
 * Plain JSON, never mutated: every function returns a new runner.
 */
export interface PromptRunner<A = unknown> {
  /** A seeded permutation of pool indices. */
  order: number[];
  /** Position in `order`; wraps if the pool runs out. */
  cursor: number;
  solved: number;
  /** Prompts thrown away by a wrong answer. */
  missed: number;
  /** Round time of the latest solve (ms), for breaking ties; null before the first. */
  lastSolveMs: number | null;
  /** What the sender has sent for the current prompt, oldest first. */
  attachments: A[];
  /** Time taken off the team's clock (e.g. for hints), in ms. */
  clockPenaltyMs: number;
}

/** A new runner over a pool of this size. Teams given the same rng walk the same order. */
export function startPrompts<A = unknown>(poolSize: number, rng: Rng): PromptRunner<A> {
  if (poolSize < 1) throw new Error('A prompt pool needs at least one prompt');
  return {
    order: rng.shuffle(Array.from({ length: poolSize }, (_, i) => i)),
    cursor: 0,
    solved: 0,
    missed: 0,
    lastSolveMs: null,
    attachments: [],
    clockPenaltyMs: 0,
  };
}

/** The pool index of the current prompt. */
export function currentIndex(runner: PromptRunner<unknown>): number {
  return runner.order[runner.cursor % runner.order.length]!;
}

/** The current prompt. */
export function currentPrompt<P>(runner: PromptRunner<unknown>, pool: readonly P[]): P {
  const prompt = pool[currentIndex(runner)];
  if (prompt === undefined) throw new Error('Prompt pool is smaller than the runner');
  return prompt;
}

/** Moves to the next prompt, scoring if it was solved. Attachments are cleared. */
export function advancePrompt<A>(
  runner: PromptRunner<A>,
  outcome: { solved: boolean; atMs: number },
): PromptRunner<A> {
  return {
    ...runner,
    cursor: runner.cursor + 1,
    solved: runner.solved + (outcome.solved ? 1 : 0),
    missed: runner.missed + (outcome.solved ? 0 : 1),
    lastSolveMs: outcome.solved ? outcome.atMs : runner.lastSolveMs,
    attachments: [],
  };
}

/** Adds something the sender sent for the current prompt. */
export function attachToPrompt<A>(runner: PromptRunner<A>, item: A): PromptRunner<A> {
  return { ...runner, attachments: [...runner.attachments, item] };
}

/** Takes time off the team's clock. */
export function addClockPenalty<A>(runner: PromptRunner<A>, ms: number): PromptRunner<A> {
  return { ...runner, clockPenaltyMs: runner.clockPenaltyMs + Math.max(0, ms) };
}

/**
 * Compare-puzzle score for a runner: prompts solved, ties broken by the earlier last solve.
 * roundMs is the round length, so an earlier solve gives a higher tiebreak.
 */
export function promptScore(
  runner: PromptRunner<unknown>,
  roundMs: number,
): { points: number; tiebreak: number } {
  return {
    points: runner.solved,
    tiebreak: runner.lastSolveMs === null ? 0 : Math.max(1, roundMs - runner.lastSolveMs),
  };
}

/**
 * A word or short phrase in the form answers are compared in: lower case, accents and punctuation
 * stripped, spaces collapsed ("Rush-hour!" and "rush hour" match).
 */
export function normalizeWord(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Whether a guess names the prompt (both normalized). */
export function sameWord(guess: string, prompt: string): boolean {
  return normalizeWord(guess) === normalizeWord(prompt);
}
