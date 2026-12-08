import {
  DEFAULT_FREE_PUZZLES,
  cheapestPack,
  packsUnlock,
  type PackId,
  type PuzzleOption,
} from '@split-signal/shared';
import type { StatsDb } from '../stats/stats-db';

/**
 * Who can start what. Any host can start the puzzles on the free list; the rest need a pack (see
 * PACKS): the Starter pack unlocks the launch catalog, Founder Supporter everything. A room uses its
 * host's packs, and the check happens on the server when a match starts. The free list is a
 * setting (database, then SPLIT_SIGNAL_FREE_PUZZLES, then DEFAULT_FREE_PUZZLES), so puzzles can be
 * swapped without a deploy.
 *
 * Without accounts (a server with no Google sign-in) there's no way to pay, so there's no paywall.
 */
export { DEFAULT_FREE_PUZZLES };
const FREE_PUZZLES_KEY = 'free_puzzles';

export interface EntitlementOptions {
  /** Comma-separated puzzle ids (SPLIT_SIGNAL_FREE_PUZZLES). */
  freePuzzlesEnv?: string;
  /** Known puzzle ids, to drop stale ones from the list. */
  catalogIds: readonly string[];
}

export class Entitlements {
  constructor(
    private readonly db: StatsDb | null,
    private readonly options: EntitlementOptions,
  ) {}

  /** Whether puzzles off the free list are locked for hosts without a pack. */
  get paywall(): boolean {
    return this.db !== null;
  }

  freePuzzles(): string[] {
    const stored = this.db?.getSetting(FREE_PUZZLES_KEY);
    let list: unknown = null;
    if (stored) {
      try {
        list = JSON.parse(stored);
      } catch {
        list = null;
      }
    }
    if (!Array.isArray(list)) {
      list = this.options.freePuzzlesEnv
        ? this.options.freePuzzlesEnv.split(',').map((id) => id.trim())
        : DEFAULT_FREE_PUZZLES;
    }
    const known = new Set(this.options.catalogIds);
    return (list as unknown[]).filter(
      (id): id is string => typeof id === 'string' && known.has(id),
    );
  }

  /** Replaces the free list (null goes back to the environment's or the default). */
  setFreePuzzles(ids: string[] | null): string | null {
    if (!this.db) return 'There are no accounts on this server, so everything is free';
    if (ids) {
      const known = new Set(this.options.catalogIds);
      const unknown = ids.filter((id) => !known.has(id));
      if (unknown.length > 0) return `Unknown puzzles: ${unknown.join(', ')}`;
    }
    this.db.setSetting(FREE_PUZZLES_KEY, ids ? JSON.stringify([...new Set(ids)]) : null);
    return null;
  }

  /** A host's packs: their account's, or none for a host who isn't signed in. */
  packsOf(userId: string | undefined): PackId[] {
    if (!userId || !this.db) return [];
    return this.db.user(userId)?.packs ?? [];
  }

  /**
   * Marks the picker's options with the cheapest way to get each one and whether this room (with
   * its host's packs) can start it.
   */
  mark(options: readonly PuzzleOption[], hostPacks: readonly PackId[]): PuzzleOption[] {
    const free = new Set(this.freePuzzles());
    return options.map((o) => {
      if (!this.paywall || free.has(o.id)) return { ...o, pack: 'free', locked: false };
      return { ...o, pack: cheapestPack(o.id), locked: !packsUnlock(hostPacks, o.id) };
    });
  }

  /** Records a paid puzzle being started, for dispute evidence. */
  logStart(userId: string | undefined, roomCode: string, puzzleIds: readonly string[]): void {
    if (!this.db || !userId) return;
    const free = new Set(this.freePuzzles());
    for (const id of new Set(puzzleIds)) {
      if (!free.has(id)) this.db.logEntitlement(userId, roomCode, id);
    }
  }
}
