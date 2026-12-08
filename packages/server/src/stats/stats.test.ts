import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CLAIM_WINDOW_MS } from '@split-signal/shared';
import { describe, expect, it } from 'vitest';
import { AccountService, NeedsAgeError, type IdTokenVerifier } from './accounts';
import { summarizeMatch, type MatchRecord } from './record';
import { SESSION_TTL_MS, StatsDb } from './stats-db';

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

const verifier: IdTokenVerifier = {
  clientId: 'client',
  // The test "token" is just the Google id and name.
  verify: async (token) => {
    const [sub, name] = token.split(':');
    if (!sub) throw new Error('bad token');
    return { sub, name: name ?? 'Player' };
  },
};

const match = (overrides: Partial<Parameters<typeof summarizeMatch>[0]> = {}): MatchRecord =>
  summarizeMatch({
    roomCode: 'BCDF',
    startedAt: 1000,
    endedAt: 9000,
    endedBy: 'completed',
    teams: [
      {
        id: 'red',
        players: [
          { id: 'p1', name: 'Ada' },
          { id: 'p2', name: 'Bo' },
        ],
      },
      { id: 'blue', players: [{ id: 'p3', name: 'Cy' }] },
    ],
    standings: [
      { teamId: 'red', score: 2, rank: 1 },
      { teamId: 'blue', score: 1, rank: 2 },
    ],
    history: [
      {
        round: 0,
        puzzleId: 'sliding-grid',
        puzzleName: 'Sliding Grid',
        winCondition: 'race',
        outcome: 'won',
        winnerTeamId: 'red',
        results: [
          { teamId: 'red', solved: true, elapsedMs: 42_000 },
          { teamId: 'blue', solved: false },
        ],
        points: { red: 1, blue: 0 },
      },
      {
        round: 1,
        puzzleId: 'padlock',
        puzzleName: 'Padlock',
        winCondition: 'compare',
        outcome: 'won',
        winnerTeamId: 'blue',
        results: [
          { teamId: 'red', solved: true, moves: 9, elapsedMs: 50_000 },
          { teamId: 'blue', solved: true, moves: 6, elapsedMs: 60_000 },
        ],
        points: { red: 0, blue: 1 },
      },
      {
        round: 2,
        puzzleId: 'ghost-ink',
        puzzleName: 'Ghost Ink',
        winCondition: 'compare',
        outcome: 'won',
        winnerTeamId: 'red',
        results: [
          { teamId: 'red', solved: true, points: 81.5, elapsedMs: 70_000 },
          { teamId: 'blue', solved: false, points: 40 },
        ],
        points: { red: 1, blue: 0 },
      },
    ],
    ...overrides,
  });

describe('summarizeMatch', () => {
  it('gives each player their team’s results, rounds won, and whether they won', () => {
    const record = match();
    const ada = record.players.find((p) => p.playerId === 'p1')!;
    expect(ada).toMatchObject({ teamId: 'red', won: true, roundsWon: 2 });
    expect(ada.results[0]).toEqual({
      round: 0,
      puzzleId: 'sliding-grid',
      puzzleName: 'Sliding Grid',
      winCondition: 'race',
      solved: true,
      elapsedMs: 42_000,
      wonRound: true,
    });
    expect(record.players.find((p) => p.playerId === 'p3')).toMatchObject({
      won: false,
      roundsWon: 1,
    });
    expect(record.rounds).toBe(3);
  });

  it('calls a draw nobody’s win', () => {
    const drawn = match({
      standings: [
        { teamId: 'red', score: 1, rank: 1 },
        { teamId: 'blue', score: 1, rank: 1 },
      ],
    });
    expect(drawn.players.every((p) => !p.won)).toBe(true);
  });
});

describe('StatsDb', () => {
  it('creates an account per Google id and keeps its name current', () => {
    const db = new StatsDb(':memory:');
    const a = db.upsertUser({ sub: 'g1', name: 'Ada' });
    const again = db.upsertUser({ sub: 'g1', name: 'Ada L.' });
    expect(again).toEqual({ id: a.id, name: 'Ada L.', packs: [] });
    expect(db.upsertUser({ sub: 'g2', name: 'Bo' }).id).not.toBe(a.id);
    // A chosen display name outlasts the Google name.
    db.rename(a.id, 'Countess');
    expect(db.upsertUser({ sub: 'g1', name: 'Ada' }).name).toBe('Countess');
  });

  it('keeps packs, refunds and Paddle customers, and flags', () => {
    const c = clock();
    const db = new StatsDb(':memory:', c.now);
    const ada = db.upsertUser({ sub: 'g1', name: 'Ada' });
    expect(db.grantPack(ada.id, 'starter', 'paddle', 'txn_1')).toBe(true);
    expect(db.grantPack(ada.id, 'starter', 'paddle', 'txn_1')).toBe(false);
    db.grantPack(ada.id, 'founder', 'admin');
    expect(db.user(ada.id)?.packs).toEqual(['starter', 'founder']);
    expect(db.revokePurchase('txn_1')).toBe(ada.id);
    expect(db.revokePurchase('txn_unknown')).toBeNull();
    expect(db.user(ada.id)?.packs).toEqual(['founder']);
    expect(db.revokePack(ada.id, 'founder')).toBe(true);
    expect(db.revokePack(ada.id, 'founder')).toBe(false);
    expect(db.user(ada.id)?.packs).toEqual([]);
    expect(db.purchases(ada.id).map((p) => [p.pack, p.source, p.revokedAt !== null])).toEqual([
      ['founder', 'admin', true],
      ['starter', 'paddle', true],
    ]);

    db.setCustomer(ada.id, 'ctm_1');
    expect(db.billingByCustomer('ctm_1')?.userId).toBe(ada.id);
    expect(db.billing(ada.id)).toEqual({ userId: ada.id, customerId: 'ctm_1', flagged: false });
    db.flag(ada.id);
    expect(db.billing(ada.id)?.flagged).toBe(true);
    db.unflag(ada.id);
    expect(db.billing(ada.id)?.flagged).toBe(false);
  });

  it('turns Pro accounts into Founders when upgrading an old database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'split-signal-'));
    const path = join(dir, 'stats.db');
    try {
      const fresh = new StatsDb(path);
      const ada = fresh.upsertUser({ sub: 'g1', name: 'Ada' });
      const bo = fresh.upsertUser({ sub: 'g2', name: 'Bo' });
      const cy = fresh.upsertUser({ sub: 'g3', name: 'Cy' });
      fresh.close();
      // Back to the schema before packs: Ada is Pro for good, Bo's Pro ran out, Cy is free.
      const raw = new DatabaseSync(path);
      raw.exec('DROP TABLE purchases; PRAGMA user_version = 2;');
      raw
        .prepare("UPDATE users SET tier = 'pro', pro_until = NULL WHERE id = ?")
        .run(Number(ada.id));
      raw.prepare("UPDATE users SET tier = 'pro', pro_until = 1 WHERE id = ?").run(Number(bo.id));
      raw.close();
      const upgraded = new StatsDb(path);
      expect(upgraded.user(ada.id)?.packs).toEqual(['founder']);
      expect(upgraded.purchases(ada.id)[0]?.source).toBe('migration');
      expect(upgraded.user(bo.id)?.packs).toEqual([]);
      expect(upgraded.user(cy.id)?.packs).toEqual([]);
      upgraded.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('logs payments, consents, and each webhook event once', () => {
    const c = clock();
    const db = new StatsDb(':memory:', c.now);
    const ada = db.upsertUser({ sub: 'g1', name: 'Ada' });
    expect(db.firstSighting('evt_1', 'transaction.completed')).toBe(true);
    expect(db.firstSighting('evt_1', 'transaction.completed')).toBe(false);
    db.recordPayment({
      userId: ada.id,
      transactionId: 'txn_1',
      amount: '500',
      currency: 'USD',
      status: 'completed',
    });
    db.recordPayment({
      userId: ada.id,
      transactionId: 'txn_1',
      amount: '500',
      currency: 'USD',
      status: 'completed',
    });
    db.recordConsent(ada.id, 'terms');
    c.advance(10);
    db.recordConsent(ada.id, 'terms');
    expect(db.consentsSince(ada.id, c.now() - 5)).toBe(1);
    expect(db.consentsSince(ada.id, 0)).toBe(2);
    db.recordEvent('room.created', 'v1', ada.id, { code: 'BCDF' });
    db.recordEvent('room.created', 'v2', null);
    expect(db.eventCounts(0)).toEqual([{ type: 'room.created', count: 2 }]);
  });

  it('keeps sessions until they lapse or are signed out', () => {
    const c = clock();
    const db = new StatsDb(':memory:', c.now);
    const user = db.upsertUser({ sub: 'g1', name: 'Ada' });
    const token = db.createSession(user.id);
    expect(db.sessionUser(token)).toEqual(user);
    expect(db.sessionUser('x'.repeat(43))).toBeNull();
    c.advance(SESSION_TTL_MS - 1000);
    expect(db.sessionUser(token)).toEqual(user); // using it extends it
    c.advance(SESSION_TTL_MS - 1000);
    expect(db.sessionUser(token)).toEqual(user);
    c.advance(SESSION_TTL_MS + 1);
    expect(db.sessionUser(token)).toBeNull();
    const other = db.createSession(user.id);
    db.deleteSession(other);
    expect(db.sessionUser(other)).toBeNull();
  });

  it('adds up matches, wins, rounds and personal bests', () => {
    const db = new StatsDb(':memory:');
    const user = db.upsertUser({ sub: 'g1', name: 'Ada' });
    const record = match();
    const ada = record.players.find((p) => p.playerId === 'p1')!;
    const id1 = db.saveMatch(record);
    expect(db.savePlayer(id1, user.id, ada)).toBe(true);
    // The same person in two seats of one match counts once.
    expect(
      db.savePlayer(
        id1,
        user.id,
        record.players.find((p) => p.playerId === 'p2')!,
      ),
    ).toBe(false);

    // A second match, lost, with a faster Sliding Grid.
    const second = match({
      standings: [
        { teamId: 'blue', score: 2, rank: 1 },
        { teamId: 'red', score: 1, rank: 2 },
      ],
    });
    const faster = second.players.find((p) => p.playerId === 'p1')!;
    faster.results[0] = { ...faster.results[0]!, elapsedMs: 30_000 };
    db.savePlayer(db.saveMatch(second), user.id, faster);

    const stats = db.stats(user.id);
    expect(stats).toMatchObject({ matchesPlayed: 2, matchesWon: 1, roundsWon: 4 });
    expect(stats.bests).toEqual([
      { puzzleId: 'ghost-ink', puzzleName: 'Ghost Ink', plays: 2, mostPoints: 81.5 },
      { puzzleId: 'padlock', puzzleName: 'Padlock', plays: 2, fewestMoves: 9 },
      { puzzleId: 'sliding-grid', puzzleName: 'Sliding Grid', plays: 2, fastestMs: 30_000 },
    ]);
  });

  it('deletes an account with its sessions, results, and matches left empty', () => {
    const db = new StatsDb(':memory:');
    const ada = db.upsertUser({ sub: 'g1', name: 'Ada' });
    const bo = db.upsertUser({ sub: 'g2', name: 'Bo' });
    const record = match();
    const shared = db.saveMatch(record);
    db.savePlayer(shared, ada.id, record.players[0]!);
    db.savePlayer(shared, bo.id, record.players[2]!);
    db.savePlayer(db.saveMatch(record), ada.id, record.players[0]!);
    const token = db.createSession(ada.id);

    db.deleteUser(ada.id);
    expect(db.sessionUser(token)).toBeNull();
    expect(db.stats(ada.id)).toEqual({ matchesPlayed: 0, matchesWon: 0, roundsWon: 0, bests: [] });
    expect(db.stats(bo.id).matchesPlayed).toBe(1);
    // Signing in again starts a fresh account.
    expect(db.upsertUser({ sub: 'g1', name: 'Ada' }).id).not.toBe(ada.id);
  });

  it('starts empty for a new account', () => {
    const db = new StatsDb(':memory:');
    const user = db.upsertUser({ sub: 'g1', name: 'Ada' });
    expect(db.stats(user.id)).toEqual({ matchesPlayed: 0, matchesWon: 0, roundsWon: 0, bests: [] });
  });
});

describe('AccountService', () => {
  function service() {
    const c = clock();
    const db = new StatsDb(':memory:', c.now);
    return { accounts: new AccountService(db, verifier, c.now), db, c };
  }

  it('signs in with Google and resumes by session token', async () => {
    const { accounts } = service();
    // A new account needs the age check first; nothing is stored without it.
    await expect(accounts.signIn('g1:Ada')).rejects.toBeInstanceOf(NeedsAgeError);
    const session = await accounts.signIn('g1:Ada', true);
    expect(session.user.name).toBe('Ada');
    // Returning accounts sign straight in.
    expect((await accounts.signIn('g1:Ada')).user.id).toBe(session.user.id);
    expect(accounts.resume(session.token)).toEqual(session);
    accounts.signOut(session.token);
    expect(accounts.resume(session.token)).toBeNull();
    await expect(accounts.signIn(':', true)).rejects.toThrow();
  });

  it('renames accounts within limits', async () => {
    const { accounts } = service();
    const ada = (await accounts.signIn('g1:Ada', true)).user;
    expect(accounts.rename(ada, '  Countess  ')?.name).toBe('Countess');
    expect(accounts.rename(ada, '   ')).toBeNull();
    expect(accounts.user(ada.id)?.name).toBe('Countess');
  });

  it('saves signed-in players at once and holds guests’ results for claiming', async () => {
    const { accounts } = service();
    const ada = (await accounts.signIn('g1:Ada', true)).user;
    const outcome = accounts.recordMatch(match(), (id) => (id === 'p1' ? ada : null));
    expect(outcome.saved).toEqual(['p1']);
    expect(outcome.unsaved.map((u) => u.playerId)).toEqual(['p2', 'p3']);
    expect(accounts.stats(ada).matchesPlayed).toBe(1);

    const cy = (await accounts.signIn('g3:Cy', true)).user;
    const claim = outcome.unsaved.find((u) => u.playerId === 'p3')!;
    expect(accounts.claim(claim.claimToken, cy)).toBe(true);
    expect(accounts.stats(cy)).toMatchObject({ matchesPlayed: 1, matchesWon: 0, roundsWon: 1 });
    // A claim works once.
    expect(accounts.claim(claim.claimToken, cy)).toBe(false);
  });

  it('lets a claim lapse after the window', async () => {
    const { accounts, c } = service();
    const outcome = accounts.recordMatch(match(), () => null);
    c.advance(CLAIM_WINDOW_MS + 1);
    const bo = (await accounts.signIn('g2:Bo', true)).user;
    expect(accounts.claim(outcome.unsaved[0]!.claimToken, bo)).toBe(false);
    expect(accounts.stats(bo).matchesPlayed).toBe(0);
  });
});
