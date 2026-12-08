/**
 * What can be bought: one-time packs, never subscriptions. The Starter pack is the catalog as it
 * was at launch; Founder Supporter is every puzzle, now and later. Puzzles added after launch are
 * in no pack until one is made for them, so only Founder (or the free list) unlocks them.
 */
export type PackId = 'starter' | 'founder';

export interface Pack {
  id: PackId;
  name: string;
  /** Display price where Paddle's localized one isn't available. Keep it in step with Paddle. */
  price: string;
  /** One line for the upgrade sheet and the site. */
  blurb: string;
  /** The puzzles it unlocks; null is every puzzle, now and in the future. */
  puzzles: readonly string[] | null;
}

/** The match catalog at launch (packages/puzzles/index.ts), frozen: the Starter pack's puzzles. */
export const STARTER_PUZZLES: readonly string[] = [
  'sliding-grid',
  'padlock',
  'color-mix',
  'melody-sort',
  'split-keyboard',
  'elevators',
  'recipe-cipher',
  'radio-tune',
  'ghost-ink',
  'split-hairs',
  'echo-claw',
  'color-sweep',
  'airtime',
  'pick-six',
  'bad-advice',
  'going-once',
  'walkie',
  'pass-it-on',
  'telegraph',
  'dictionary',
  'overdraft',
  'card-talk',
  'yappin-maze',
  'hot-mic',
  'earshot',
  'mixtape',
  'geo-picture',
  'sound-escape',
  'art-thief',
  'spitting-image',
  'texas-toldem',
];

/** Cheapest first: the picker labels a locked puzzle with the first pack that has it. */
export const PACKS: readonly Pack[] = [
  {
    id: 'starter',
    name: 'Starter pack',
    price: '$5',
    blurb: 'Every game we have today, yours to keep.',
    puzzles: STARTER_PUZZLES,
  },
  {
    id: 'founder',
    name: 'Founder Supporter',
    price: '$20',
    blurb: 'Every game, now and in the future. Thanks for backing us early.',
    puzzles: null,
  },
];

export const isPackId = (value: unknown): value is PackId => PACKS.some((p) => p.id === value);

export const packById = (id: PackId): Pack => PACKS.find((p) => p.id === id)!;

/** Whether these packs unlock a puzzle (free puzzles aside). */
export function packsUnlock(owned: readonly PackId[], puzzleId: string): boolean {
  return owned.some((id) => {
    const pack = PACKS.find((p) => p.id === id);
    return pack !== undefined && (pack.puzzles === null || pack.puzzles.includes(puzzleId));
  });
}

/** The cheapest pack with this puzzle (Founder has them all). */
export function cheapestPack(puzzleId: string): PackId {
  return (PACKS.find((p) => p.puzzles === null || p.puzzles.includes(puzzleId)) ?? PACKS.at(-1)!)
    .id;
}

/** Whether buying `pack` would unlock anything these packs don't already. */
export function packWorthBuying(owned: readonly PackId[], pack: PackId): boolean {
  if (owned.includes(pack) || owned.includes('founder')) return false;
  return true;
}

/**
 * A signed-in player. Hosts need an account (it's what a room's puzzles are unlocked by); guests
 * join with just a name.
 */
export interface AccountUser {
  id: string;
  /** Display name, editable; starts as the Google account's name. */
  name: string;
  /** Packs this account owns (bought or granted, not refunded). */
  packs: PackId[];
}

/** A player's best result on one puzzle. Which fields apply depends on how the puzzle is won. */
export interface PersonalBest {
  puzzleId: string;
  puzzleName: string;
  plays: number;
  /** Race puzzles: fastest solve. */
  fastestMs?: number;
  /** Compare puzzles won on moves: fewest moves in a solve. */
  fewestMoves?: number;
  /** Compare puzzles won on points: most points. */
  mostPoints?: number;
}

export interface AccountStats {
  matchesPlayed: number;
  matchesWon: number;
  roundsWon: number;
  bests: PersonalBest[];
}

/** How long a guest has to sign in and claim a finished match's results. */
export const CLAIM_WINDOW_MS = 30 * 60_000;

/**
 * The puzzles any host can start when nothing else is set (the server's free list falls back to
 * SPLIT_SIGNAL_FREE_PUZZLES, then this): one silent, one voice, one drawing, one arena.
 */
export const DEFAULT_FREE_PUZZLES = ['sliding-grid', 'padlock', 'ghost-ink', 'pick-six'];
