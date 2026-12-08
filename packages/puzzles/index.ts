import type { AnyPuzzleServerModule } from '@split-signal/shared';
import ghostInk from './ghost-ink/server';
import padlock from './padlock/server';
import pickSix from './pick-six/server';
import pressTheButton from './press-the-button/server';
import pressTogether from './press-together/server';
import slidingGrid from './sliding-grid/server';

/**
 * The puzzle catalog that matches pick from. To add a puzzle, import its server module and list it
 * here. Client modules are discovered automatically from each folder's client.tsx (see client.ts).
 */
export const puzzles: readonly AnyPuzzleServerModule[] = [slidingGrid, padlock, ghostInk, pickSix];

/**
 * Development-only puzzles: never picked for real matches, but playable via --puzzle <id>.
 */
export const devPuzzles: readonly AnyPuzzleServerModule[] = [pressTheButton, pressTogether];

export function findPuzzle(id: string): AnyPuzzleServerModule | undefined {
  return [...puzzles, ...devPuzzles].find((p) => p.manifest.id === id);
}
