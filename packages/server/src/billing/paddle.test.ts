import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { StatsDb } from '../stats/stats-db';
import { DEFAULT_FREE_PUZZLES, Entitlements } from './entitlements';
import { Billing, paddleFromEnv, verifySignature, type PaddleEvent } from './paddle';

const SECRET = 'pdl_ntfset_secret';
const NOW = Date.parse('2026-12-08T12:00:00Z');

const sign = (body: string, ts = Math.floor(NOW / 1000), secret = SECRET) =>
  `ts=${ts};h1=${createHmac('sha256', secret).update(`${ts}:${body}`).digest('hex')}`;

describe('verifySignature', () => {
  const body = '{"event_id":"evt_1"}';

  it('accepts a fresh signature over the exact body', () => {
    expect(verifySignature(body, sign(body), SECRET, NOW)).toBe(true);
    // Several h1 while a secret rotates: any match will do.
    const rotating = `${sign(body)};h1=${'0'.repeat(64)}`;
    expect(verifySignature(body, rotating, SECRET, NOW)).toBe(true);
  });

  it('refuses a changed body, another secret, an old signature, or junk', () => {
    expect(verifySignature(`${body} `, sign(body), SECRET, NOW)).toBe(false);
    expect(verifySignature(body, sign(body, undefined, 'other'), SECRET, NOW)).toBe(false);
    expect(verifySignature(body, sign(body, Math.floor(NOW / 1000) - 600), SECRET, NOW)).toBe(
      false,
    );
    expect(verifySignature(body, undefined, SECRET, NOW)).toBe(false);
    expect(verifySignature(body, 'ts=abc;h1=00', SECRET, NOW)).toBe(false);
    expect(verifySignature(body, `ts=${NOW / 1000}`, SECRET, NOW)).toBe(false);
  });
});

function setup(fetchFn?: typeof globalThis.fetch) {
  let now = NOW;
  const db = new StatsDb(':memory:', () => now);
  const config = {
    environment: 'sandbox' as const,
    apiKey: 'key',
    webhookSecret: SECRET,
    clientToken: 'test_token',
    prices: { starter: 'pri_starter', founder: 'pri_founder' },
  };
  const billing = new Billing(config, db, fetchFn, () => now);
  const ada = db.upsertUser({ sub: 'g1', name: 'Ada' });
  let n = 0;
  const event = (type: string, data: unknown): PaddleEvent => ({
    event_id: `evt_${++n}`,
    event_type: type,
    data,
  });
  return { db, billing, ada, event, advance: (ms: number) => (now += ms) };
}

const transaction = (
  id: string,
  priceId: string,
  customData: Record<string, unknown> | null,
  extra: Record<string, unknown> = {},
) => ({
  id,
  status: 'completed',
  customer_id: 'ctm_1',
  custom_data: customData,
  items: [{ price: { id: priceId }, quantity: 1 }],
  details: { totals: { total: priceId === 'pri_founder' ? '2000' : '500', currency_code: 'USD' } },
  ...extra,
});

describe('Billing webhooks', () => {
  it('grants the pack a completed transaction paid for, once, and remembers the customer', () => {
    const { db, billing, ada, event } = setup();
    const txn = transaction('txn_1', 'pri_starter', { userId: ada.id });
    expect(billing.handle(event('transaction.completed', txn))).toBe(ada.id);
    expect(billing.handle(event('transaction.completed', txn))).toBeNull(); // a retry is a new event id, but the same purchase
    expect(db.user(ada.id)?.packs).toEqual(['starter']);
    expect(db.purchases(ada.id)).toEqual([
      expect.objectContaining({ pack: 'starter', source: 'paddle', transactionId: 'txn_1' }),
    ]);
    expect(db.payments(ada.id)).toEqual([
      expect.objectContaining({ transactionId: 'txn_1', amount: '500', currency: 'USD' }),
    ]);
    expect(db.billing(ada.id)).toMatchObject({ customerId: 'ctm_1', flagged: false });
  });

  it('decides the pack by price, never by custom data, and finds the account by customer', () => {
    const { db, billing, ada, event } = setup();
    billing.handle(
      event('transaction.completed', transaction('txn_1', 'pri_starter', { userId: ada.id })),
    );
    // No custom data this time: the customer id finds Ada. A price id in the line items counts too.
    const founder = transaction('txn_2', 'pri_other', null, {
      details: { line_items: [{ price_id: 'pri_founder' }], totals: { total: '2000' } },
    });
    expect(billing.handle(event('transaction.completed', founder))).toBe(ada.id);
    expect(db.user(ada.id)?.packs).toEqual(['starter', 'founder']);
  });

  it('records payments for unknown prices or accounts without granting anything', () => {
    const { db, billing, ada, event } = setup();
    expect(
      billing.handle(
        event('transaction.completed', transaction('txn_1', 'pri_other', { userId: ada.id })),
      ),
    ).toBeNull();
    expect(db.user(ada.id)?.packs).toEqual([]);
    expect(db.payments(ada.id)).toHaveLength(1);
    const stranger = transaction(
      'txn_2',
      'pri_founder',
      { userId: '999' },
      { customer_id: 'ctm_9' },
    );
    expect(billing.handle(event('transaction.completed', stranger))).toBeNull();
  });

  it('takes the pack back after a full refund or a chargeback, and flags the account', () => {
    const { db, billing, ada, event } = setup();
    billing.handle(
      event('transaction.completed', transaction('txn_1', 'pri_starter', { userId: ada.id })),
    );
    const pending = {
      action: 'refund',
      status: 'pending_approval',
      type: 'full',
      transaction_id: 'txn_1',
    };
    expect(billing.handle(event('adjustment.created', pending))).toBeNull();
    expect(db.user(ada.id)?.packs).toEqual(['starter']);
    const partial = { ...pending, status: 'approved', type: 'partial' };
    expect(billing.handle(event('adjustment.updated', partial))).toBeNull();
    expect(db.user(ada.id)?.packs).toEqual(['starter']);
    expect(billing.handle(event('adjustment.updated', { ...pending, status: 'approved' }))).toBe(
      ada.id,
    );
    expect(db.user(ada.id)?.packs).toEqual([]);
    expect(db.billing(ada.id)?.flagged).toBe(true);

    db.unflag(ada.id);
    billing.handle(
      event('transaction.completed', transaction('txn_2', 'pri_founder', { userId: ada.id })),
    );
    billing.handle(event('adjustment.created', { action: 'chargeback', transaction_id: 'txn_2' }));
    expect(db.user(ada.id)?.packs).toEqual([]);
    expect(db.billing(ada.id)?.flagged).toBe(true);
  });

  it('only flags on a chargeback warning', () => {
    const { db, billing, ada, event } = setup();
    billing.handle(
      event('transaction.completed', transaction('txn_1', 'pri_founder', { userId: ada.id })),
    );
    billing.handle(
      event('adjustment.created', { action: 'chargeback_warning', customer_id: 'ctm_1' }),
    );
    expect(db.user(ada.id)?.packs).toEqual(['founder']);
    expect(db.billing(ada.id)?.flagged).toBe(true);
  });
});

describe('Billing API calls', () => {
  it('opens a portal session for a paying customer', async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ data: { urls: { general: { overview: 'https://portal' } } } }),
        ),
    );
    const { billing, ada, event } = setup(fetchFn);
    expect(await billing.portalUrl(ada.id)).toBeNull();
    billing.handle(
      event('transaction.completed', transaction('txn_1', 'pri_starter', { userId: ada.id })),
    );
    expect(await billing.portalUrl(ada.id)).toBe('https://portal');
    expect(fetchFn).toHaveBeenCalledWith(
      'https://sandbox-api.paddle.com/customers/ctm_1/portal-sessions',
      expect.objectContaining({
        method: 'POST',
        body: '{}',
        headers: expect.objectContaining({ Authorization: 'Bearer key' }),
      }),
    );
  });

  it('reports Paddle errors', async () => {
    const fetchFn = vi.fn(async () => new Response('{}', { status: 400 }));
    const { billing, ada, event } = setup(fetchFn);
    billing.handle(
      event('transaction.completed', transaction('txn_1', 'pri_starter', { userId: ada.id })),
    );
    await expect(billing.portalUrl(ada.id)).rejects.toThrow(/400/);
  });
});

describe('paddleFromEnv', () => {
  const env = {
    PADDLE_API_KEY: 'k',
    PADDLE_WEBHOOK_SECRET: 's',
    PADDLE_CLIENT_TOKEN: 'c',
    PADDLE_PRICE_STARTER: 'p1',
    PADDLE_PRICE_FOUNDER: 'p2',
  };

  it('needs every setting, has a price per pack, and defaults to the sandbox', () => {
    expect(paddleFromEnv({})).toBeNull();
    expect(paddleFromEnv({ ...env, PADDLE_PRICE_FOUNDER: '' })).toBeNull();
    expect(paddleFromEnv(env)).toMatchObject({
      environment: 'sandbox',
      prices: { starter: 'p1', founder: 'p2' },
    });
    expect(paddleFromEnv({ ...env, PADDLE_ENV: 'production' })?.environment).toBe('production');
  });
});

describe('Entitlements', () => {
  const catalogIds = [...DEFAULT_FREE_PUZZLES, 'mixtape', 'earshot'];
  const option = (id: string) => ({
    id,
    name: id,
    description: '',
    fits: true,
    pack: 'free' as const,
    locked: false,
  });

  it('has no paywall without accounts', () => {
    const entitlements = new Entitlements(null, { catalogIds });
    expect(entitlements.paywall).toBe(false);
    expect(entitlements.packsOf('1')).toEqual([]);
    expect(entitlements.mark([option('mixtape')], [])[0]).toMatchObject({
      pack: 'free',
      locked: false,
    });
  });

  it('locks puzzles off the free list unless a pack the host owns has them', () => {
    const db = new StatsDb(':memory:');
    const entitlements = new Entitlements(db, { catalogIds: [...catalogIds, 'brand-new'] });
    const options = [option('padlock'), option('mixtape'), option('brand-new')];
    const marked = (packs: Parameters<typeof entitlements.mark>[1]) =>
      entitlements.mark(options, packs).map((o) => [o.id, o.pack, o.locked]);
    expect(marked([])).toEqual([
      ['padlock', 'free', false],
      ['mixtape', 'starter', true],
      // Puzzles added after launch are in no pack yet: only Founder has them.
      ['brand-new', 'founder', true],
    ]);
    expect(marked(['starter'])).toEqual([
      ['padlock', 'free', false],
      ['mixtape', 'starter', false],
      ['brand-new', 'founder', true],
    ]);
    expect(marked(['founder']).every(([, , locked]) => locked === false)).toBe(true);

    const ada = db.upsertUser({ sub: 'g1', name: 'Ada' });
    expect(entitlements.packsOf(undefined)).toEqual([]);
    db.grantPack(ada.id, 'founder', 'admin');
    expect(entitlements.packsOf(ada.id)).toEqual(['founder']);
  });

  it('takes the free list from the database, then the environment, then the default', () => {
    const db = new StatsDb(':memory:');
    expect(new Entitlements(db, { catalogIds }).freePuzzles()).toEqual(DEFAULT_FREE_PUZZLES);
    const entitlements = new Entitlements(db, {
      catalogIds,
      freePuzzlesEnv: 'mixtape, gone, earshot',
    });
    expect(entitlements.freePuzzles()).toEqual(['mixtape', 'earshot']);
    expect(entitlements.setFreePuzzles(['padlock', 'nope'])).toMatch(/Unknown puzzles: nope/);
    expect(entitlements.setFreePuzzles(['padlock', 'padlock'])).toBeNull();
    expect(entitlements.freePuzzles()).toEqual(['padlock']);
    entitlements.setFreePuzzles(null);
    expect(entitlements.freePuzzles()).toEqual(['mixtape', 'earshot']);
  });

  it('logs paid puzzles a host starts, for dispute evidence', () => {
    const db = new StatsDb(':memory:');
    const ada = db.upsertUser({ sub: 'g1', name: 'Ada' });
    const entitlements = new Entitlements(db, { catalogIds });
    entitlements.logStart(ada.id, 'BCDF', ['padlock', 'mixtape', 'mixtape']);
    expect(db.entitlementLog(ada.id)).toEqual([
      expect.objectContaining({ roomCode: 'BCDF', puzzleId: 'mixtape' }),
    ]);
  });
});
