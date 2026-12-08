import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  isPackId,
  type AccountStats,
  type AccountUser,
  type PackId,
  type PersonalBest,
} from '@split-signal/shared';
import type { GoogleIdentity } from '../auth/google';
import type { MatchInfo, PlayerRecord } from './record';

/** Signed-in sessions last this long since last use. */
export const SESSION_TTL_MS = 90 * 24 * 60 * 60_000;

// Bump SCHEMA_VERSION and add a step to MIGRATIONS for any schema change.
const MIGRATIONS = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    google_sub TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE matches (
    id INTEGER PRIMARY KEY,
    room_code TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    rounds INTEGER NOT NULL,
    ended_by TEXT NOT NULL
  );
  CREATE TABLE match_players (
    match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    team_id TEXT NOT NULL,
    won INTEGER NOT NULL,
    rounds_won INTEGER NOT NULL,
    PRIMARY KEY (match_id, user_id)
  );
  CREATE TABLE puzzle_results (
    id INTEGER PRIMARY KEY,
    match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    round INTEGER NOT NULL,
    puzzle_id TEXT NOT NULL,
    puzzle_name TEXT NOT NULL,
    win_condition TEXT NOT NULL,
    solved INTEGER NOT NULL,
    elapsed_ms INTEGER,
    moves INTEGER,
    points REAL,
    won_round INTEGER NOT NULL
  );
  CREATE INDEX puzzle_results_by_user ON puzzle_results (user_id, puzzle_id);
  CREATE INDEX sessions_by_expiry ON sessions (expires_at);
  `,
  // Launch: display names, Pro (Paddle), settings, and the records disputes need.
  `
  ALTER TABLE users ADD COLUMN display_name TEXT;
  ALTER TABLE users ADD COLUMN age_confirmed_at INTEGER;
  ALTER TABLE users ADD COLUMN tier TEXT NOT NULL DEFAULT 'free';
  ALTER TABLE users ADD COLUMN pro_until INTEGER;
  ALTER TABLE users ADD COLUMN subscription_status TEXT;
  ALTER TABLE users ADD COLUMN paddle_customer_id TEXT;
  ALTER TABLE users ADD COLUMN paddle_subscription_id TEXT;
  ALTER TABLE users ADD COLUMN flagged INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN paddle_event_at INTEGER;
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE entitlement_log (
    id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    room_code TEXT NOT NULL,
    puzzle_id TEXT NOT NULL,
    started_at INTEGER NOT NULL
  );
  CREATE INDEX entitlement_log_by_user ON entitlement_log (user_id, started_at);
  CREATE TABLE payments (
    id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    paddle_transaction_id TEXT NOT NULL UNIQUE,
    amount TEXT NOT NULL,
    currency TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE paddle_events (
    event_id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    received_at INTEGER NOT NULL
  );
  CREATE TABLE checkout_consents (
    id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    terms TEXT NOT NULL,
    accepted_at INTEGER NOT NULL
  );
  CREATE TABLE sign_ins (
    id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    at INTEGER NOT NULL
  );
  CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    type TEXT NOT NULL,
    visitor TEXT,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    data TEXT
  );
  CREATE INDEX events_by_type ON events (type, at);
  `,
  // One-time packs replace the Pro subscription. Pro accounts (bought or granted) become Founders;
  // the old tier and subscription columns are left unused.
  `
  CREATE TABLE purchases (
    id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    pack TEXT NOT NULL,
    source TEXT NOT NULL,
    paddle_transaction_id TEXT UNIQUE,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
  );
  CREATE INDEX purchases_by_user ON purchases (user_id);
  INSERT INTO purchases (user_id, pack, source, created_at)
    SELECT id, 'founder', 'migration', CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM users
    WHERE tier = 'pro'
      AND (pro_until IS NULL OR pro_until > CAST(strftime('%s', 'now') AS INTEGER) * 1000);
  `,
];

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const USER_COLUMNS = `users.id AS id, users.name AS google_name, users.display_name AS display_name,
  users.paddle_customer_id AS customer_id, users.flagged AS flagged`;

interface UserRow {
  id: number;
  google_name: string;
  display_name: string | null;
  customer_id: string | null;
  flagged: number;
}

/** A user's billing details, for the Paddle side of things. */
export interface BillingRecord {
  userId: string;
  customerId: string | null;
  /** Refunded or disputed: can't buy again until support lifts it. */
  flagged: boolean;
}

/** How an account got a pack. */
export type PurchaseSource = 'paddle' | 'admin' | 'migration';

export interface Purchase {
  pack: PackId;
  source: PurchaseSource;
  transactionId: string | null;
  at: number;
  revokedAt: number | null;
}

/**
 * Accounts and stats, in SQLite (Node's built-in driver). Stores only a Google account id and a
 * display name per user, plus match results. Session tokens are stored hashed.
 */
export class StatsDb {
  private readonly db: DatabaseSync;

  constructor(
    path: string,
    private readonly now: () => number = Date.now,
  ) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (path !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL;');
    this.migrate();
  }

  private migrate() {
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get() as {
      user_version: number;
    };
    for (let v = version; v < MIGRATIONS.length; v++) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(MIGRATIONS[v]!);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
  }

  /** An account as the game sees it: display name and the packs it owns. */
  private toUser(row: UserRow): AccountUser {
    return {
      id: String(row.id),
      name: row.display_name ?? row.google_name,
      packs: this.packs(String(row.id)),
    };
  }

  /** The packs an account owns now (not refunded), in PACKS order. */
  packs(userId: string): PackId[] {
    const rows = this.db
      .prepare('SELECT DISTINCT pack FROM purchases WHERE user_id = ? AND revoked_at IS NULL')
      .all(Number(userId)) as Array<{ pack: string }>;
    const owned = new Set(rows.map((r) => r.pack));
    return (['starter', 'founder'] as const).filter((id) => owned.has(id));
  }

  /**
   * Gives an account a pack. A Paddle purchase is recorded once per transaction (webhooks are
   * retried); returns whether anything was recorded.
   */
  grantPack(
    userId: string,
    pack: PackId,
    source: PurchaseSource,
    transactionId: string | null = null,
  ): boolean {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO purchases (user_id, pack, source, paddle_transaction_id, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(Number(userId), pack, source, transactionId, this.now());
    return result.changes > 0;
  }

  /** Takes a pack away (every live purchase of it). Returns whether the account had it. */
  revokePack(userId: string, pack: PackId): boolean {
    const result = this.db
      .prepare(
        'UPDATE purchases SET revoked_at = ? WHERE user_id = ? AND pack = ? AND revoked_at IS NULL',
      )
      .run(this.now(), Number(userId), pack);
    return result.changes > 0;
  }

  /** A refunded or charged-back Paddle transaction: revokes its pack. Returns the account, if any. */
  revokePurchase(transactionId: string): string | null {
    const row = this.db
      .prepare('SELECT user_id AS userId FROM purchases WHERE paddle_transaction_id = ?')
      .get(transactionId) as { userId: number | null } | undefined;
    this.db
      .prepare(
        'UPDATE purchases SET revoked_at = ? WHERE paddle_transaction_id = ? AND revoked_at IS NULL',
      )
      .run(this.now(), transactionId);
    return row && row.userId !== null ? String(row.userId) : null;
  }

  /** Every purchase on an account, newest first (for support and disputes). */
  purchases(userId: string): Purchase[] {
    const rows = this.db
      .prepare(
        `SELECT pack, source, paddle_transaction_id AS transactionId, created_at AS at,
           revoked_at AS revokedAt
         FROM purchases WHERE user_id = ? ORDER BY created_at DESC, id DESC`,
      )
      .all(Number(userId)) as unknown as Array<Purchase & { pack: string }>;
    return rows.filter((r) => isPackId(r.pack));
  }

  /** Whether a Google account already has a user here. */
  hasUser(googleSub: string): boolean {
    return this.db.prepare('SELECT 1 FROM users WHERE google_sub = ?').get(googleSub) !== undefined;
  }

  /**
   * Finds or creates the account for a Google identity, keeping its Google name current (the
   * display name, once set, stays). ageConfirmedAt is stored when the account is created.
   */
  upsertUser(identity: GoogleIdentity, ageConfirmedAt: number | null = null): AccountUser {
    const now = this.now();
    this.db
      .prepare(
        `INSERT INTO users (google_sub, name, created_at, last_seen_at, age_confirmed_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (google_sub) DO UPDATE SET name = excluded.name, last_seen_at = excluded.last_seen_at`,
      )
      .run(identity.sub, identity.name, now, now, ageConfirmedAt);
    const row = this.db
      .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE google_sub = ?`)
      .get(identity.sub) as unknown as UserRow;
    this.db.prepare('INSERT INTO sign_ins (user_id, at) VALUES (?, ?)').run(row.id, now);
    return this.toUser(row);
  }

  user(userId: string): AccountUser | null {
    const row = this.db
      .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`)
      .get(Number(userId));
    return row ? this.toUser(row as unknown as UserRow) : null;
  }

  rename(userId: string, displayName: string): void {
    this.db
      .prepare('UPDATE users SET display_name = ? WHERE id = ?')
      .run(displayName, Number(userId));
  }

  billing(userId: string): BillingRecord | null {
    const row = this.db
      .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`)
      .get(Number(userId)) as unknown as UserRow | undefined;
    return row ? this.toBilling(row) : null;
  }

  /** The account a Paddle customer belongs to. */
  billingByCustomer(customerId: string): BillingRecord | null {
    const row = this.db
      .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE paddle_customer_id = ?`)
      .get(customerId) as unknown as UserRow | undefined;
    return row ? this.toBilling(row) : null;
  }

  private toBilling(row: UserRow): BillingRecord {
    return { userId: String(row.id), customerId: row.customer_id, flagged: row.flagged === 1 };
  }

  /** Remembers an account's Paddle customer (for receipts, and webhooks without custom data). */
  setCustomer(userId: string, customerId: string): void {
    this.db
      .prepare('UPDATE users SET paddle_customer_id = ? WHERE id = ?')
      .run(customerId, Number(userId));
  }

  /** After a refund or chargeback: the account can't buy again. */
  flag(userId: string): void {
    this.db.prepare('UPDATE users SET flagged = 1 WHERE id = ?').run(Number(userId));
  }

  unflag(userId: string): void {
    this.db.prepare('UPDATE users SET flagged = 0 WHERE id = ?').run(Number(userId));
  }

  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      { value: string } | undefined;
    return row?.value ?? null;
  }

  setSetting(key: string, value: string | null): void {
    if (value === null) this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
    else {
      this.db
        .prepare(
          'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        )
        .run(key, value);
    }
  }

  /** A paid puzzle's match start, kept as evidence for disputes. */
  logEntitlement(userId: string, roomCode: string, puzzleId: string): void {
    this.db
      .prepare(
        'INSERT INTO entitlement_log (user_id, room_code, puzzle_id, started_at) VALUES (?, ?, ?, ?)',
      )
      .run(Number(userId), roomCode, puzzleId, this.now());
  }

  /** The paid puzzles an account started, newest first (evidence for a dispute). */
  entitlementLog(
    userId: string,
    limit = 200,
  ): Array<{ roomCode: string; puzzleId: string; at: number }> {
    return this.db
      .prepare(
        `SELECT room_code AS roomCode, puzzle_id AS puzzleId, started_at AS at FROM entitlement_log
         WHERE user_id = ? ORDER BY started_at DESC, id DESC LIMIT ?`,
      )
      .all(Number(userId), limit) as Array<{ roomCode: string; puzzleId: string; at: number }>;
  }

  /** An account's payments, newest first. */
  payments(userId: string): Array<{
    transactionId: string;
    amount: string;
    currency: string;
    status: string;
    at: number;
  }> {
    return this.db
      .prepare(
        `SELECT paddle_transaction_id AS transactionId, amount, currency, status, created_at AS at
         FROM payments WHERE user_id = ? ORDER BY created_at DESC, id DESC`,
      )
      .all(Number(userId)) as Array<{
      transactionId: string;
      amount: string;
      currency: string;
      status: string;
      at: number;
    }>;
  }

  /** Records a Paddle event id; false if it was already seen (Paddle retries). */
  firstSighting(eventId: string, type: string): boolean {
    const result = this.db
      .prepare('INSERT OR IGNORE INTO paddle_events (event_id, type, received_at) VALUES (?, ?, ?)')
      .run(eventId, type, this.now());
    return result.changes > 0;
  }

  recordPayment(payment: {
    userId: string | null;
    transactionId: string;
    amount: string;
    currency: string;
    status: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO payments (user_id, paddle_transaction_id, amount, currency, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (paddle_transaction_id) DO UPDATE SET status = excluded.status`,
      )
      .run(
        payment.userId === null ? null : Number(payment.userId),
        payment.transactionId,
        payment.amount,
        payment.currency,
        payment.status,
        this.now(),
      );
  }

  /** The terms a user ticked before checkout, with when. */
  recordConsent(userId: string, terms: string): void {
    this.db
      .prepare('INSERT INTO checkout_consents (user_id, terms, accepted_at) VALUES (?, ?, ?)')
      .run(Number(userId), terms, this.now());
  }

  /** Checkouts this user started since a time (consents are written as checkout opens). */
  consentsSince(userId: string, since: number): number {
    const row = this.db
      .prepare('SELECT count(*) AS n FROM checkout_consents WHERE user_id = ? AND accepted_at >= ?')
      .get(Number(userId), since) as { n: number };
    return Number(row.n);
  }

  /** A product analytics event (no cookies; guests are an anonymous per-visit id). */
  recordEvent(type: string, visitor: string | null, userId: string | null, data?: unknown): void {
    this.db
      .prepare('INSERT INTO events (at, type, visitor, user_id, data) VALUES (?, ?, ?, ?, ?)')
      .run(
        this.now(),
        type,
        visitor,
        userId === null ? null : Number(userId),
        data === undefined ? null : JSON.stringify(data),
      );
  }

  /** Counts of each event type since a time, for the admin report. */
  eventCounts(since: number): Array<{ type: string; count: number }> {
    return (
      this.db
        .prepare(
          'SELECT type, count(*) AS count FROM events WHERE at >= ? GROUP BY type ORDER BY count DESC',
        )
        .all(since) as Array<{ type: string; count: number }>
    ).map((r) => ({ type: r.type, count: Number(r.count) }));
  }

  createSession(userId: string): string {
    const token = randomBytes(32).toString('base64url');
    const now = this.now();
    this.db
      .prepare(
        'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      )
      .run(hashToken(token), Number(userId), now, now + SESSION_TTL_MS);
    return token;
  }

  /** The account a session token belongs to, extending the session; null if unknown or expired. */
  sessionUser(token: string): AccountUser | null {
    const now = this.now();
    const hash = hashToken(token);
    const row = this.db
      .prepare(
        `SELECT ${USER_COLUMNS} FROM sessions
         JOIN users ON users.id = sessions.user_id
         WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
      )
      .get(hash, now) as unknown as UserRow | undefined;
    if (!row) return null;
    this.db
      .prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?')
      .run(now + SESSION_TTL_MS, hash);
    return this.toUser(row);
  }

  deleteSession(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  }

  /** Removes an account with its sessions and results, and matches nobody is left in. */
  deleteUser(userId: string): void {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM users WHERE id = ?').run(Number(userId));
      this.db.exec('DELETE FROM matches WHERE id NOT IN (SELECT match_id FROM match_players)');
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  pruneSessions(): void {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(this.now());
  }

  saveMatch(match: MatchInfo): number {
    const result = this.db
      .prepare(
        'INSERT INTO matches (room_code, started_at, ended_at, rounds, ended_by) VALUES (?, ?, ?, ?, ?)',
      )
      .run(match.roomCode, match.startedAt, match.endedAt, match.rounds, match.endedBy);
    return Number(result.lastInsertRowid);
  }

  /**
   * Saves one player's part of a match to an account. Returns false if that account already has
   * this match (the same person in two seats counts once).
   */
  savePlayer(matchId: number, userId: string, player: PlayerRecord): boolean {
    this.db.exec('BEGIN');
    try {
      const inserted = this.db
        .prepare(
          `INSERT OR IGNORE INTO match_players (match_id, user_id, name, team_id, won, rounds_won)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          matchId,
          Number(userId),
          player.name,
          player.teamId,
          player.won ? 1 : 0,
          player.roundsWon,
        );
      if (inserted.changes === 0) {
        this.db.exec('ROLLBACK');
        return false;
      }
      const insertResult = this.db.prepare(
        `INSERT INTO puzzle_results (match_id, user_id, round, puzzle_id, puzzle_name, win_condition,
           solved, elapsed_ms, moves, points, won_round) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of player.results) {
        insertResult.run(
          matchId,
          Number(userId),
          r.round,
          r.puzzleId,
          r.puzzleName,
          r.winCondition,
          r.solved ? 1 : 0,
          r.elapsedMs ?? null,
          r.moves ?? null,
          r.points ?? null,
          r.wonRound ? 1 : 0,
        );
      }
      this.db.exec('COMMIT');
      return true;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  stats(userId: string): AccountStats {
    const id = Number(userId);
    const totals = this.db
      .prepare(
        `SELECT COUNT(*) AS played, COALESCE(SUM(won), 0) AS won, COALESCE(SUM(rounds_won), 0) AS rounds
         FROM match_players WHERE user_id = ?`,
      )
      .get(id) as { played: number; won: number; rounds: number };
    const rows = this.db
      .prepare(
        `SELECT puzzle_id, MAX(puzzle_name) AS puzzle_name, COUNT(*) AS plays,
           MIN(CASE WHEN win_condition = 'race' AND solved = 1 THEN elapsed_ms END) AS fastest,
           MIN(CASE WHEN win_condition = 'compare' AND solved = 1 AND points IS NULL THEN moves END) AS fewest,
           MAX(CASE WHEN win_condition = 'compare' THEN points END) AS most
         FROM puzzle_results WHERE user_id = ? GROUP BY puzzle_id ORDER BY puzzle_name`,
      )
      .all(id) as Array<{
      puzzle_id: string;
      puzzle_name: string;
      plays: number;
      fastest: number | null;
      fewest: number | null;
      most: number | null;
    }>;
    const bests: PersonalBest[] = rows.map((r) => ({
      puzzleId: r.puzzle_id,
      puzzleName: r.puzzle_name,
      plays: r.plays,
      ...(r.fastest !== null ? { fastestMs: r.fastest } : {}),
      ...(r.fewest !== null ? { fewestMoves: r.fewest } : {}),
      ...(r.most !== null ? { mostPoints: r.most } : {}),
    }));
    return {
      matchesPlayed: totals.played,
      matchesWon: totals.won,
      roundsWon: totals.rounds,
      bests,
    };
  }

  close(): void {
    this.db.close();
  }
}
