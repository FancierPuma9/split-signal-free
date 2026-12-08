import type { Rng } from './rng';

/**
 * Playing cards and Texas Hold'em hand ranking. A card is a two-character string: rank (2-9, T,
 * J, Q, K, A) then suit (s, h, d, c), e.g. 'As', 'Td', '7c'. Plain JSON, so cards live in puzzle
 * state as they are.
 */
export type Suit = 's' | 'h' | 'd' | 'c';
export type Card = string;

export const SUITS: readonly Suit[] = ['s', 'h', 'd', 'c'];
const RANK_CHARS = '23456789TJQKA';

/** Rank as a number: 2-10, then J 11, Q 12, K 13, A 14. */
export function rankOf(card: Card): number {
  const index = RANK_CHARS.indexOf(card[0] ?? '');
  if (index < 0) throw new Error(`Not a card: ${card}`);
  return index + 2;
}

export function suitOf(card: Card): Suit {
  const suit = card[1];
  if (suit !== 's' && suit !== 'h' && suit !== 'd' && suit !== 'c')
    throw new Error(`Not a card: ${card}`);
  return suit;
}

export function isCard(value: unknown): value is Card {
  return typeof value === 'string' && /^[2-9TJQKA][shdc]$/.test(value);
}

/** All 52 cards, in order. */
export function newDeck(): Card[] {
  return SUITS.flatMap((suit) => [...RANK_CHARS].map((rank) => `${rank}${suit}`));
}

/** A shuffled deck. */
export function shuffledDeck(rng: Rng): Card[] {
  return rng.shuffle(newDeck());
}

export const HAND_CATEGORIES = [
  'High card',
  'Pair',
  'Two pair',
  'Three of a kind',
  'Straight',
  'Flush',
  'Full house',
  'Four of a kind',
  'Straight flush',
] as const;

/**
 * A hand's strength: [category (index into HAND_CATEGORIES), then the ranks that decide ties, in
 * order]. Compare two with compareHands; higher wins.
 */
export type HandRank = number[];

/** The highest straight in a set of ranks (5 for the A-2-3-4-5 wheel), or 0. */
function straightTop(ranks: ReadonlySet<number>): number {
  for (let top = 14; top >= 5; top--) {
    let run = true;
    for (let r = top; r > top - 5; r--) {
      if (!ranks.has(r === 1 ? 14 : r)) {
        run = false;
        break;
      }
    }
    if (run) return top;
  }
  return 0;
}

/** The best five-card hand among 5 to 7 cards. */
export function evaluateHand(cards: readonly Card[]): HandRank {
  if (cards.length < 5 || cards.length > 7) throw new Error('Rank 5 to 7 cards');
  const ranks = cards.map(rankOf).sort((a, b) => b - a);

  const bySuit = new Map<Suit, number[]>();
  for (const card of cards) {
    bySuit.set(suitOf(card), [...(bySuit.get(suitOf(card)) ?? []), rankOf(card)]);
  }
  const flushRanks = [...bySuit.values()].find((r) => r.length >= 5)?.sort((a, b) => b - a);

  if (flushRanks) {
    const top = straightTop(new Set(flushRanks));
    if (top) return [8, top];
  }

  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  // Groups by size, then rank: e.g. [[4, 9], [2, 13], [1, 5]].
  const groups = [...counts.entries()]
    .map(([rank, count]) => [count, rank] as const)
    .sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const kickers = (exclude: number[], n: number) =>
    [...new Set(ranks)].filter((r) => !exclude.includes(r)).slice(0, n);

  const [first, second] = groups;
  if (first && first[0] === 4) return [7, first[1], ...kickers([first[1]], 1)];
  if (first && first[0] === 3) {
    const pair = groups.slice(1).find(([count]) => count >= 2);
    if (pair) return [6, first[1], pair[1]];
  }
  if (flushRanks) return [5, ...flushRanks.slice(0, 5)];
  const straight = straightTop(new Set(ranks));
  if (straight) return [4, straight];
  if (first && first[0] === 3) return [3, first[1], ...kickers([first[1]], 2)];
  if (first && second && first[0] === 2 && second[0] === 2) {
    return [2, first[1], second[1], ...kickers([first[1], second[1]], 1)];
  }
  if (first && first[0] === 2) return [1, first[1], ...kickers([first[1]], 3)];
  return [0, ...ranks.slice(0, 5)];
}

/** Positive if a beats b, negative if b wins, 0 for a split. */
export function compareHands(a: HandRank, b: HandRank): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

const RANK_NAMES: Record<number, string> = {
  2: 'Twos',
  3: 'Threes',
  4: 'Fours',
  5: 'Fives',
  6: 'Sixes',
  7: 'Sevens',
  8: 'Eights',
  9: 'Nines',
  10: 'Tens',
  11: 'Jacks',
  12: 'Queens',
  13: 'Kings',
  14: 'Aces',
};
const HIGH_NAMES: Record<number, string> = {
  5: 'Five',
  6: 'Six',
  7: 'Seven',
  8: 'Eight',
  9: 'Nine',
  10: 'Ten',
  11: 'Jack',
  12: 'Queen',
  13: 'King',
  14: 'Ace',
};

/** A short name for a hand, e.g. "Full house, Kings over Fives". */
export function describeHand(hand: HandRank): string {
  const [category = 0, a = 0, b = 0] = hand;
  const name = HAND_CATEGORIES[category] ?? 'High card';
  switch (category) {
    case 8:
      return a === 14 ? 'Royal flush' : `${name}, ${HIGH_NAMES[a]} high`;
    case 7:
    case 3:
    case 1:
      return `${name}, ${RANK_NAMES[a]}`;
    case 6:
      return `${name}, ${RANK_NAMES[a]} over ${RANK_NAMES[b]}`;
    case 5:
    case 4:
    case 0:
      return `${name}, ${HIGH_NAMES[a] ?? RANK_NAMES[a]} high`;
    case 2:
      return `${name}, ${RANK_NAMES[a]} and ${RANK_NAMES[b]}`;
    default:
      return name;
  }
}

/**
 * Splits the chips everyone put in into a main pot and side pots, and pays each pot to the best
 * hand among the players who are still in and paid into it. contributions: chips each seat put in
 * this hand (folded seats included). hands: the ranked hand of every seat still in. Odd chips go
 * to the winner earliest in `order` (the seats from the left of the button).
 */
export function settlePots(
  contributions: Record<string, number>,
  hands: Record<string, HandRank>,
  order: readonly string[],
): Record<string, number> {
  const payouts: Record<string, number> = {};
  const levels = [...new Set(Object.values(contributions).filter((c) => c > 0))].sort(
    (a, b) => a - b,
  );
  let previous = 0;
  for (const level of levels) {
    // Every contribution is a level, so each pot is one slice of everyone who reached it.
    const inPot = Object.entries(contributions).filter(([, c]) => c >= level);
    const pot = (level - previous) * inPot.length;
    previous = level;
    const reached = inPot.map(([seat]) => seat).filter((seat) => hands[seat] !== undefined);
    // Only folded seats reached this level: it goes to the best hand still in.
    const contenders = reached.length > 0 ? reached : Object.keys(hands);
    if (contenders.length === 0) continue;
    let best: string[] = [];
    for (const seat of contenders) {
      const cmp = best.length === 0 ? 1 : compareHands(hands[seat]!, hands[best[0]!]!);
      if (cmp > 0) best = [seat];
      else if (cmp === 0) best.push(seat);
    }
    best.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const share = Math.floor(pot / best.length);
    let odd = pot - share * best.length;
    for (const seat of best) {
      payouts[seat] = (payouts[seat] ?? 0) + share + (odd > 0 ? 1 : 0);
      if (odd > 0) odd--;
    }
  }
  return payouts;
}
