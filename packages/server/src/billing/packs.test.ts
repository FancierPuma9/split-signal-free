import {
  DEFAULT_FREE_PUZZLES,
  PACKS,
  STARTER_PUZZLES,
  cheapestPack,
  packWorthBuying,
  packsUnlock,
} from '@split-signal/shared';
import { puzzles } from '@split-signal/puzzles';
import { describe, expect, it } from 'vitest';

const catalog = new Set(puzzles.map((p) => p.manifest.id));
/** The public free edition ships without the paid puzzles, so it has no Starter pack to check. */
const hasPaidPuzzles = puzzles.some((p) => !DEFAULT_FREE_PUZZLES.includes(p.manifest.id));

describe('packs', () => {
  it.skipIf(!hasPaidPuzzles)(
    'sells the launch catalog as the Starter pack, and only real puzzles',
    () => {
      for (const id of STARTER_PUZZLES) expect(catalog.has(id), id).toBe(true);
      expect(new Set(STARTER_PUZZLES).size).toBe(STARTER_PUZZLES.length);
    },
  );

  it('lists packs cheapest first, with Founder covering everything', () => {
    expect(PACKS.map((p) => p.id)).toEqual(['starter', 'founder']);
    expect(PACKS.at(-1)?.puzzles).toBeNull();
  });

  it('works out what a pack unlocks and whether it is worth buying', () => {
    expect(cheapestPack('mixtape')).toBe('starter');
    expect(cheapestPack('made-after-launch')).toBe('founder');
    expect(packsUnlock([], 'mixtape')).toBe(false);
    expect(packsUnlock(['starter'], 'mixtape')).toBe(true);
    expect(packsUnlock(['starter'], 'made-after-launch')).toBe(false);
    expect(packsUnlock(['founder'], 'made-after-launch')).toBe(true);
    expect(packWorthBuying([], 'starter')).toBe(true);
    expect(packWorthBuying(['starter'], 'starter')).toBe(false);
    expect(packWorthBuying(['starter'], 'founder')).toBe(true);
    expect(packWorthBuying(['founder'], 'starter')).toBe(false);
  });
});
