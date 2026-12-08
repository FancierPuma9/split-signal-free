import {
  CHECKOUT_TERMS,
  type AnyPuzzleServerModule,
  type ClientMessage,
} from '@split-signal/shared';
import { describe, expect, it, vi } from 'vitest';
import { Entitlements } from './billing/entitlements';
import { Billing } from './billing/paddle';
import { GameServer } from './game-server';
import { AccountService, type IdTokenVerifier } from './stats/accounts';
import { StatsDb } from './stats/stats-db';
import { inbox, tapPuzzle } from './test/fixtures';

const TIMINGS = { introMs: 100, countdownMs: 100, scoreboardMs: 100, defaultRaceGraceMs: 0 };

// Test credentials look like JWTs; the stub reads the account id and name from the first part.
const credential = (sub: string, name: string) => `${sub}.${name}.sig`;
const verifier: IdTokenVerifier = {
  clientId: 'client-123',
  verify: async (token) => {
    const [sub, name] = token.split('.');
    if (sub === 'bad') throw new Error('bad token');
    return { sub: sub!, name: name! };
  },
};

const PADDLE = {
  environment: 'sandbox' as const,
  apiKey: 'key',
  webhookSecret: 'secret',
  clientToken: 'test_token',
  prices: { starter: 'pri_starter', founder: 'pri_founder' },
};

interface SetupOptions {
  accounts?: boolean;
  billing?: boolean;
  devLogin?: boolean;
  fetch?: typeof globalThis.fetch;
}

function setup({ accounts: withAccounts = true, billing, devLogin, fetch }: SetupOptions = {}) {
  let now = 0;
  const db = new StatsDb(':memory:', () => now);
  const accounts = withAccounts ? new AccountService(db, verifier, () => now) : undefined;
  // 'tap' is free; 'tap-pro' is in no pack (like a puzzle added after launch): Founder only.
  const catalog = [
    tapPuzzle() as AnyPuzzleServerModule,
    tapPuzzle({ id: 'tap-pro', name: 'Tap Pro' }) as AnyPuzzleServerModule,
  ];
  const entitlements = new Entitlements(withAccounts ? db : null, {
    freePuzzlesEnv: 'tap',
    catalogIds: catalog.map((p) => p.manifest.id),
  });
  const server = new GameServer({
    catalog,
    now: () => now,
    timings: TIMINGS,
    log: () => {},
    entitlements,
    ...(accounts ? { accounts } : {}),
    ...(billing ? { billing: new Billing(PADDLE, db, fetch, () => now) } : {}),
    ...(devLogin ? { devLogin } : {}),
  });
  const client = (ip?: string) => {
    const box = inbox();
    const conn = { send: box.send, ...(ip ? { ip } : {}) };
    server.connect(conn);
    return { ...box, conn, send: (m: ClientMessage) => server.handle(conn, m) };
  };
  const run = (ms: number) => {
    for (let t = 0; t < ms; t += 10) {
      now += 10;
      server.tick();
      server.sweep();
    }
  };
  return { server, client, run, db, entitlements };
}

type Client = ReturnType<ReturnType<typeof setup>['client']>;

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Signs a new account in, through the age check. */
async function signUp(tab: Client, sub: string, name: string) {
  tab.send({ type: 'auth.google', credential: credential(sub, name), ageConfirmed: true });
  await settle();
  return tab.last('auth.session')!;
}

/** A signed-in host's room with a guest, seated and locked. */
async function lobby(env: ReturnType<typeof setup>) {
  const host = env.client();
  const guest = env.client();
  const session = await signUp(host, 'g1', 'Ada');
  host.send({ type: 'room.create', name: 'Host' });
  const code = host.last('room.state')!.room.code;
  guest.send({ type: 'room.join', code, name: 'Guest' });
  host.send({ type: 'lobby.settings', settings: { rounds: 1 } });
  host.send({ type: 'lobby.seat', teamId: 'red' });
  guest.send({ type: 'lobby.seat', teamId: 'blue' });
  host.send({ type: 'lobby.lock', locked: true });
  return { host, guest, session };
}

describe('GameServer accounts', () => {
  it('says whether sign-in, dev sign-in and payments are available', () => {
    expect(setup().client().last('server.hello')).toEqual({
      type: 'server.hello',
      googleClientId: 'client-123',
      devLogin: false,
      paywall: true,
      billing: null,
    });
    expect(setup({ billing: true, devLogin: true }).client().last('server.hello')).toMatchObject({
      devLogin: true,
      billing: {
        environment: 'sandbox',
        clientToken: 'test_token',
        prices: { starter: 'pri_starter', founder: 'pri_founder' },
      },
    });
    const guestOnly = setup({ accounts: false }).client();
    expect(guestOnly.last('server.hello')).toMatchObject({ googleClientId: null, paywall: false });
    guestOnly.send({ type: 'auth.google', credential: credential('g1', 'Ada') });
    expect(guestOnly.last('error')?.message).toMatch(/isn't set up/);
  });

  it('asks a new account to confirm its age before creating it', async () => {
    const { client, db } = setup();
    const tab = client();
    tab.send({ type: 'auth.google', credential: credential('g1', 'Ada') });
    await settle();
    expect(tab.last('auth.needsAge')).toBeDefined();
    expect(tab.last('auth.session')).toBeUndefined();
    expect(db.hasUser('g1')).toBe(false);

    const session = await signUp(tab, 'g1', 'Ada');
    expect(session.user).toMatchObject({ name: 'Ada', packs: [] });
    // Returning accounts aren't asked again.
    const later = client();
    later.send({ type: 'auth.google', credential: credential('g1', 'Ada') });
    await settle();
    expect(later.last('auth.session')?.user.id).toBe(session.user.id);
  });

  it('limits new accounts from one address', async () => {
    const { client } = setup();
    for (let i = 0; i < 5; i++) await signUp(client('1.2.3.4'), `g${i}`, 'X');
    const sixth = client('1.2.3.4');
    sixth.send({ type: 'auth.google', credential: credential('g9', 'X'), ageConfirmed: true });
    await settle();
    expect(sixth.last('error')?.message).toMatch(/Too many new accounts/);
    expect((await signUp(client('5.6.7.8'), 'g9', 'X')).user.name).toBe('X');
  });

  it('signs in, resumes on a new connection, and signs out', async () => {
    const { client } = setup();
    const tab = client();
    const session = await signUp(tab, 'g1', 'Ada');
    expect(session.user.name).toBe('Ada');

    const later = client();
    later.send({ type: 'auth.resume', token: session.token });
    expect(later.last('auth.session')?.user).toEqual(session.user);
    later.send({ type: 'auth.signOut' });
    expect(later.last('auth.signedOut')).toBeDefined();

    const again = client();
    again.send({ type: 'auth.resume', token: session.token });
    expect(again.last('auth.signedOut')?.reason).toMatch(/expired/);
  });

  it('signs in by name only when dev sign-in is on', () => {
    const off = setup().client();
    off.send({ type: 'auth.dev', name: 'Ada' });
    expect(off.last('error')?.message).toMatch(/Dev sign-in isn't on/);

    const on = setup({ devLogin: true }).client();
    on.send({ type: 'auth.dev', name: 'Ada' });
    expect(on.last('auth.needsAge')).toBeDefined();
    on.send({ type: 'auth.dev', name: 'Ada', ageConfirmed: true });
    expect(on.last('auth.session')?.user.name).toBe('Ada');
  });

  it('reports a failed sign-in', async () => {
    const { client } = setup();
    const tab = client();
    tab.send({ type: 'auth.google', credential: credential('bad', 'x'), ageConfirmed: true });
    await settle();
    expect(tab.last('auth.signedOut')?.reason).toMatch(/failed/);
    tab.send({ type: 'stats.get' });
    expect(tab.last('error')?.message).toMatch(/Sign in/);
  });

  it('renames an account everywhere it is signed in', async () => {
    const { client } = setup();
    const tab = client();
    const { token } = await signUp(tab, 'g1', 'Ada');
    const other = client();
    other.send({ type: 'auth.resume', token });
    tab.send({ type: 'account.rename', name: 'Countess' });
    expect(other.last('account.updated')?.user.name).toBe('Countess');
    expect(tab.last('account.updated')?.user.name).toBe('Countess');
  });

  it('needs hosts to sign in, but not guests', async () => {
    const { client } = setup();
    const guest = client();
    guest.send({ type: 'room.create', name: 'Guest' });
    expect(guest.last('error')?.message).toMatch(/Sign in with Google to host/);

    const host = client();
    await signUp(host, 'g1', 'Ada');
    host.send({ type: 'room.create', name: 'Host' });
    const code = host.last('room.state')!.room.code;
    guest.send({ type: 'room.join', code, name: 'Guest' });
    expect(guest.last('room.state')?.room.players).toHaveLength(2);
  });

  it('lets anyone host when the server has no accounts, with nothing locked', () => {
    const { client } = setup({ accounts: false });
    const host = client();
    host.send({ type: 'room.create', name: 'Host' });
    const room = host.last('room.state')!.room;
    expect(room.hostPacks).toEqual([]);
    expect(room.puzzles.every((p) => !p.locked && p.pack === 'free')).toBe(true);
  });

  it('locks puzzles the host has no pack for, checks at start, and unlocks live', async () => {
    const env = setup();
    const { host, guest, session } = await lobby(env);
    const pro = () => host.last('room.state')!.room.puzzles.find((p) => p.id === 'tap-pro')!;
    expect(host.last('room.state')?.room.hostPacks).toEqual([]);
    expect(pro()).toMatchObject({ pack: 'founder', locked: true });
    // Guests see the same padlocks.
    expect(guest.last('room.state')!.room.puzzles.find((p) => p.id === 'tap-pro')?.locked).toBe(
      true,
    );

    host.send({ type: 'lobby.settings', settings: { playlist: ['tap-pro'] } });
    expect(host.last('room.state')?.room.startBlockers).toContain(
      'Tap Pro needs Founder Supporter: only the host needs it',
    );
    host.send({ type: 'lobby.start' });
    expect(host.last('error')?.message).toMatch(/needs Founder Supporter/);
    expect(host.last('room.state')?.room.status).toBe('lobby');

    // The Starter pack doesn't have it (it's newer than the pack).
    env.db.grantPack(session.user.id, 'starter', 'admin');
    env.server.accountChanged(session.user.id);
    expect(host.last('account.updated')?.user.packs).toEqual(['starter']);
    expect(pro().locked).toBe(true);

    // A webhook grants Founder: the lobby unlocks without a reload.
    env.db.grantPack(session.user.id, 'founder', 'paddle', 'txn_1');
    env.server.accountChanged(session.user.id);
    expect(host.last('account.updated')?.user.packs).toEqual(['starter', 'founder']);
    expect(pro().locked).toBe(false);
    expect(guest.last('room.state')?.room.hostPacks).toEqual(['starter', 'founder']);
    host.send({ type: 'lobby.start' });
    expect(host.last('room.state')?.room.status).toBe('in-match');
    expect(host.last('match.state')?.match.puzzle.id).toBe('tap-pro');
  });

  it('draws only free puzzles at random for a free host', async () => {
    const env = setup();
    const { host } = await lobby(env);
    host.send({ type: 'lobby.settings', settings: { rounds: 5 } });
    host.send({ type: 'lobby.start' });
    env.run(150);
    const started = host.all('match.state').map((m) => m.match.puzzle.id);
    expect(new Set(started)).toEqual(new Set(['tap']));
  });

  it('refreshes every lobby when the free list changes', async () => {
    const env = setup();
    const { host } = await lobby(env);
    env.entitlements.setFreePuzzles(['tap', 'tap-pro']);
    env.server.catalogChanged();
    expect(host.last('room.state')!.room.puzzles.every((p) => !p.locked)).toBe(true);
  });

  it('opens checkout after the terms are ticked, within limits', async () => {
    const env = setup({ billing: true });
    const tab = env.client();
    const { user } = await signUp(tab, 'g1', 'Ada');

    tab.send({ type: 'billing.checkout', pack: 'starter', terms: 'something else' });
    expect(tab.last('error')?.message).toMatch(/Tick the box/);
    tab.send({ type: 'billing.checkout', pack: 'starter', terms: CHECKOUT_TERMS });
    expect(tab.last('billing.checkout')).toEqual({
      type: 'billing.checkout',
      priceId: 'pri_starter',
      customData: { userId: user.id },
    });
    for (let i = 0; i < 4; i++)
      tab.send({ type: 'billing.checkout', pack: 'starter', terms: CHECKOUT_TERMS });
    expect(tab.all('billing.checkout')).toHaveLength(5);
    tab.send({ type: 'billing.checkout', pack: 'starter', terms: CHECKOUT_TERMS });
    expect(tab.last('error')?.message).toMatch(/Too many checkouts/);

    env.db.flag(user.id);
    const other = env.client();
    await signUp(other, 'g2', 'Bo');
    const bo = other.last('auth.session')!.user;
    env.db.flag(bo.id);
    other.send({ type: 'billing.checkout', pack: 'starter', terms: CHECKOUT_TERMS });
    expect(other.last('error')?.message).toMatch(/can't buy again/);

    // No buying a pack twice, and nothing to buy once you're a Founder.
    const third = env.client();
    const cy = (await signUp(third, 'g3', 'Cy')).user;
    env.db.grantPack(cy.id, 'starter', 'admin');
    third.send({ type: 'billing.checkout', pack: 'starter', terms: CHECKOUT_TERMS });
    expect(third.last('error')?.message).toMatch(/already have that pack/);
    third.send({ type: 'billing.checkout', pack: 'founder', terms: CHECKOUT_TERMS });
    expect(third.last('billing.checkout')?.priceId).toBe('pri_founder');
    env.db.grantPack(cy.id, 'founder', 'admin');
    third.send({ type: 'billing.checkout', pack: 'founder', terms: CHECKOUT_TERMS });
    expect(third.last('error')?.message).toMatch(/already have every game/);
  });

  it('says payments are not set up yet when Paddle is not configured', async () => {
    const env = setup();
    const tab = env.client();
    await signUp(tab, 'g1', 'Ada');
    tab.send({ type: 'billing.checkout', pack: 'starter', terms: CHECKOUT_TERMS });
    expect(tab.last('error')?.message).toMatch(/Payments aren't set up/);
  });

  it('records product events, without names, and limits how many a connection sends', async () => {
    const env = setup();
    const { host } = await lobby(env);
    host.send({ type: 'track', event: 'puzzle.lockedTap', data: { puzzle: 'tap-pro' } });
    for (let i = 0; i < 40; i++) host.send({ type: 'track', event: 'upgrade.opened' });
    const counts = Object.fromEntries(env.db.eventCounts(0).map((e) => [e.type, e.count]));
    expect(counts['room.created']).toBe(1);
    expect(counts['puzzle.lockedTap']).toBe(1);
    expect(counts['upgrade.opened']).toBe(29);
  });

  it('saves signed-in players after a match and lets guests claim theirs', async () => {
    const env = setup();
    const { host, guest } = await lobby(env);
    host.send({ type: 'lobby.start' });
    env.run(200);
    host.send({ type: 'match.action', payload: { type: 'solve' } });
    env.run(200);
    expect(host.last('match.state')?.match.phase).toBe('finished');

    expect(host.last('results.saved')).toBeDefined();
    host.send({ type: 'stats.get' });
    expect(host.last('stats')?.stats).toMatchObject({
      matchesPlayed: 1,
      matchesWon: 1,
      roundsWon: 1,
    });
    expect(host.last('stats')?.stats.bests[0]).toMatchObject({
      puzzleId: 'tap',
      fastestMs: expect.any(Number),
    });

    const unsaved = guest.last('results.unsaved')!;
    expect(unsaved.expiresInMs).toBeGreaterThan(0);
    guest.send({ type: 'results.claim', claimToken: unsaved.claimToken });
    expect(guest.last('error')?.message).toMatch(/Sign in first/);
    await signUp(guest, 'g2', 'Bo');
    guest.send({ type: 'results.claim', claimToken: unsaved.claimToken });
    expect(guest.last('results.saved')).toBeDefined();
    guest.send({ type: 'stats.get' });
    expect(guest.last('stats')?.stats).toMatchObject({
      matchesPlayed: 1,
      matchesWon: 0,
      roundsWon: 0,
    });

    // Nothing is recorded twice when later state changes come through.
    env.run(1000);
    host.send({ type: 'stats.get' });
    expect(host.last('stats')?.stats.matchesPlayed).toBe(1);
  });

  it('deletes an account and signs it out everywhere', async () => {
    const { client } = setup();
    const tab = client();
    const { token } = await signUp(tab, 'g1', 'Ada');
    const other = client();
    other.send({ type: 'auth.resume', token });
    const stranger = client();
    await signUp(stranger, 'g2', 'Bo');

    tab.send({ type: 'account.delete' });
    expect(tab.last('auth.signedOut')?.reason).toMatch(/deleted/);
    expect(other.last('auth.signedOut')).toBeDefined();
    expect(stranger.last('auth.signedOut')).toBeUndefined();
    const again = client();
    again.send({ type: 'auth.resume', token });
    expect(again.last('auth.signedOut')).toBeDefined();
    tab.send({ type: 'account.delete' });
    expect(tab.last('error')?.message).toMatch(/Sign in/);
  });

  it('deletes an account with packs at once (there is nothing to cancel)', async () => {
    const fetch = vi.fn(async () => new Response('{}'));
    const env = setup({ billing: true, fetch });
    const tab = env.client();
    const { user } = await signUp(tab, 'g1', 'Ada');
    env.db.grantPack(user.id, 'founder', 'paddle', 'txn_1');
    tab.send({ type: 'account.delete' });
    await settle();
    expect(fetch).not.toHaveBeenCalled();
    expect(tab.last('auth.signedOut')?.reason).toMatch(/deleted/);
    expect(env.db.user(user.id)).toBeNull();
  });

  it('forgets who was signed in on a connection once it closes', async () => {
    const { server, client } = setup();
    const tab = client();
    tab.send({ type: 'auth.google', credential: credential('g1', 'Ada'), ageConfirmed: true });
    server.disconnect(tab.conn);
    await settle();
    tab.send({ type: 'stats.get' });
    expect(tab.last('error')?.message).toMatch(/Sign in/);
  });
});
