import { describe, expect, it } from 'vitest';
import {
  compareHands,
  describeHand,
  evaluateHand,
  isCard,
  newDeck,
  settlePots,
  shuffledDeck,
} from './cards';
import { createRng } from './rng';

const hand = (cards: string) => evaluateHand(cards.split(' '));

describe('deck', () => {
  it('has 52 distinct cards and shuffles by seed', () => {
    const deck = newDeck();
    expect(new Set(deck).size).toBe(52);
    expect(deck.every(isCard)).toBe(true);
    expect(shuffledDeck(createRng('a'))).toEqual(shuffledDeck(createRng('a')));
    expect(shuffledDeck(createRng('a'))).not.toEqual(shuffledDeck(createRng('b')));
    expect(isCard('1s')).toBe(false);
    expect(isCard('Ax')).toBe(false);
  });
});

describe('evaluateHand', () => {
  // [seven cards, expected rank, name]
  const table: Array<[string, number[], string]> = [
    ['As Ks Qs Js Ts 2d 3c', [8, 14], 'Royal flush'],
    ['9h 8h 7h 6h 5h Ah Kd', [8, 9], 'Straight flush, Nine high'],
    ['Ad 2d 3d 4d 5d Kc Kh', [8, 5], 'Straight flush, Five high'],
    ['9c 9d 9h 9s Kd 2c 3c', [7, 9, 13], 'Four of a kind, Nines'],
    ['Kc Kd Kh 5s 5d 2c 3c', [6, 13, 5], 'Full house, Kings over Fives'],
    // Two sets of trips: the lower one counts as the pair.
    ['7c 7d 7h 4s 4d 4c Ah', [6, 7, 4], 'Full house, Sevens over Fours'],
    ['Ah Jh 8h 6h 2h Kd Qc', [5, 14, 11, 8, 6, 2], 'Flush, Ace high'],
    // Flush beats the straight in the same seven cards.
    ['9h 8h 7c 6h 5d 2h Kh', [5, 13, 9, 8, 6, 2], 'Flush, King high'],
    ['Td 9c 8h 7s 6d 2c 2h', [4, 10], 'Straight, Ten high'],
    ['Ac 2d 3h 4s 5c Kd Kh', [4, 5], 'Straight, Five high'],
    ['Ac Kd Qh Js Tc 2d 2h', [4, 14], 'Straight, Ace high'],
    ['Qc Qd Qh 8s 5c 3d 2h', [3, 12, 8, 5], 'Three of a kind, Queens'],
    ['Jc Jd 4h 4s 9c 9d 2h', [2, 11, 9, 4], 'Two pair, Jacks and Nines'],
    ['Ac Ad 6h 3s Kc 9d 2h', [1, 14, 13, 9, 6], 'Pair, Aces'],
    ['Ac Jd 9h 7s 5c 3d 2h', [0, 14, 11, 9, 7, 5], 'High card, Ace high'],
  ];

  it.each(table)('%s', (cards, rank, name) => {
    expect(hand(cards)).toEqual(rank);
    expect(describeHand(hand(cards))).toBe(name);
  });

  it('works on five and six cards', () => {
    expect(hand('As Ks Qs Js Ts')).toEqual([8, 14]);
    expect(hand('2c 2d 5h 9s Kd Kc')).toEqual([2, 13, 2, 9]);
  });

  it('compares kickers, and splits identical hands', () => {
    const board = 'Kc 9d 5h 3s 2c';
    expect(compareHands(hand(`${board} Ah Jd`), hand(`${board} Ad Td`))).toBeGreaterThan(0);
    // Both play the board's straight: a split.
    const straightBoard = '9c 8d 7h 6s 5c';
    expect(compareHands(hand(`${straightBoard} 2h 2d`), hand(`${straightBoard} 3h 3d`))).toBe(0);
    expect(compareHands(hand('Ac 2d 3h 4s 5c 9d 9h'), hand('2c 3d 4h 5s 6c 9s 9c'))).toBeLessThan(
      0,
    );
  });
});

describe('settlePots', () => {
  const order = ['a', 'b', 'c'];

  it('pays the main pot to the best hand', () => {
    expect(
      settlePots(
        { a: 100, b: 100, c: 100 },
        { a: hand('Ac Ad 6h 3s Kc 9d 2h'), b: [0, 14] },
        order,
      ),
    ).toEqual({ a: 300 });
  });

  it('splits a tie, odd chip to the earliest seat', () => {
    const same = hand('9c 8d 7h 6s 5c 2h 2d');
    expect(settlePots({ a: 50, b: 50, c: 51 }, { b: same, c: same }, order)).toEqual({
      b: 75,
      c: 76,
    });
  });

  it('builds side pots for an all-in', () => {
    // a is all in for 100 with the best hand; b and c play on for 300 each.
    const pays = settlePots(
      { a: 100, b: 300, c: 300 },
      { a: [8, 14], b: [1, 13, 12, 11, 10], c: [1, 2, 5, 4, 3] },
      order,
    );
    expect(pays).toEqual({ a: 300, b: 400 });
  });

  it('keeps folded chips in the pot without letting the folder win', () => {
    const pays = settlePots({ a: 50, b: 200, c: 200 }, { b: [0, 14], c: [0, 13] }, order);
    expect(pays).toEqual({ b: 450 });
  });
});
