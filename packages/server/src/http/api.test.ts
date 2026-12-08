import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { Entitlements } from '../billing/entitlements';
import { Billing } from '../billing/paddle';
import { StatsDb } from '../stats/stats-db';
import { createApiHandler } from './api';

const SECRET = 'whsec';
const TOKEN = 'admin-token-that-is-long-enough';

let server: Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

async function start() {
  const db = new StatsDb(':memory:');
  const entitlements = new Entitlements(db, {
    catalogIds: ['padlock', 'mixtape', 'earshot'],
    freePuzzlesEnv: 'padlock',
  });
  const billing = new Billing(
    {
      environment: 'sandbox',
      apiKey: 'key',
      webhookSecret: SECRET,
      clientToken: 'test_token',
      prices: { starter: 'pri_starter', founder: 'pri_founder' },
    },
    db,
  );
  const changed: string[] = [];
  let catalogChanges = 0;
  const handler = createApiHandler({
    billing,
    admin: { token: TOKEN, db, entitlements },
    onAccountChanged: (id) => changed.push(id),
    onCatalogChanged: () => catalogChanges++,
  });
  server = createServer((req, res) => {
    if (!handler(req, res)) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { db, base, changed, catalogChanges: () => catalogChanges };
}

const signed = (body: string) => {
  const ts = Math.floor(Date.now() / 1000);
  return `ts=${ts};h1=${createHmac('sha256', SECRET).update(`${ts}:${body}`).digest('hex')}`;
};

describe('Paddle webhook route', () => {
  it('applies a signed event and pushes the change to the player', async () => {
    const { db, base, changed } = await start();
    const ada = db.upsertUser({ sub: 'g1', name: 'Ada' });
    const body = JSON.stringify({
      event_id: 'evt_1',
      event_type: 'transaction.completed',
      occurred_at: new Date().toISOString(),
      data: {
        id: 'txn_1',
        status: 'completed',
        customer_id: 'ctm_1',
        custom_data: { userId: ada.id },
        items: [{ price: { id: 'pri_founder' }, quantity: 1 }],
        details: { totals: { total: '2000', currency_code: 'USD' } },
      },
    });
    const post = (signature: string) =>
      fetch(`${base}/api/paddle/webhook`, {
        method: 'POST',
        headers: { 'Paddle-Signature': signature, 'content-type': 'application/json' },
        body,
      });
    expect((await post('ts=1;h1=00')).status).toBe(401);
    expect(db.user(ada.id)?.packs).toEqual([]);
    const ok = await post(signed(body));
    expect(ok.status).toBe(200);
    expect(db.user(ada.id)?.packs).toEqual(['founder']);
    expect(changed).toEqual([ada.id]);
    // Paddle's retry of the same event is acknowledged and ignored.
    expect((await post(signed(body))).status).toBe(200);
    expect(changed).toEqual([ada.id]);
  });

  it('refuses a signed body that is not an event', async () => {
    const { base } = await start();
    const body = '{"hello":1}';
    const res = await fetch(`${base}/api/paddle/webhook`, {
      method: 'POST',
      headers: { 'Paddle-Signature': signed(body) },
      body,
    });
    expect(res.status).toBe(400);
  });
});

describe('admin API', () => {
  const admin = (base: string, path: string, init: RequestInit = {}, token = TOKEN) =>
    fetch(`${base}/api/admin/${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    });

  it('hides itself without the token', async () => {
    const { base } = await start();
    expect((await admin(base, 'free-puzzles', {}, 'wrong')).status).toBe(404);
    expect((await fetch(`${base}/api/admin/free-puzzles`)).status).toBe(404);
  });

  it('reads and changes the free list, refreshing lobbies', async () => {
    const { base, catalogChanges } = await start();
    expect(await (await admin(base, 'free-puzzles')).json()).toEqual({ freePuzzles: ['padlock'] });
    const bad = await admin(base, 'free-puzzles', {
      method: 'PUT',
      body: JSON.stringify({ puzzles: ['nope'] }),
    });
    expect(bad.status).toBe(400);
    const set = await admin(base, 'free-puzzles', {
      method: 'PUT',
      body: JSON.stringify({ puzzles: ['mixtape', 'earshot'] }),
    });
    expect(await set.json()).toEqual({ freePuzzles: ['mixtape', 'earshot'] });
    expect(catalogChanges()).toBe(1);
    await admin(base, 'free-puzzles', { method: 'PUT', body: JSON.stringify({ puzzles: null }) });
    expect(await (await admin(base, 'free-puzzles')).json()).toEqual({ freePuzzles: ['padlock'] });
  });

  it('grants and revokes packs by hand, lifts flags, and shows an account', async () => {
    const { db, base, changed } = await start();
    const ada = db.upsertUser({ sub: 'g1', name: 'Ada' });
    db.flag(ada.id);
    const packs = (body: unknown) =>
      admin(base, `users/${ada.id}/packs`, { method: 'POST', body: JSON.stringify(body) });
    const granted = await packs({ grant: 'founder' });
    expect(((await granted.json()) as { user: { packs: string[] } }).user.packs).toEqual([
      'founder',
    ]);
    expect(changed).toEqual([ada.id]);
    expect((await packs({ grant: 'gold' })).status).toBe(400);
    expect((await packs({ grant: 'starter', revoke: 'founder' })).status).toBe(400);
    expect((await admin(base, `users/${ada.id}/tier`, { method: 'POST', body: '{}' })).status).toBe(
      404,
    );
    const revoked = await packs({ revoke: 'founder' });
    expect(((await revoked.json()) as { user: { packs: string[] } }).user.packs).toEqual([]);
    await admin(base, `users/${ada.id}/unflag`, { method: 'POST' });
    const shown = (await (await admin(base, `users/${ada.id}`)).json()) as {
      billing: { flagged: boolean };
      purchases: Array<{ pack: string; source: string; revokedAt: number | null }>;
      payments: unknown[];
    };
    expect(shown.billing.flagged).toBe(false);
    expect(shown.purchases).toEqual([
      expect.objectContaining({ pack: 'founder', source: 'admin' }),
    ]);
    expect(shown.purchases[0]?.revokedAt).not.toBeNull();
    expect(shown.payments).toEqual([]);
    expect((await admin(base, 'users/999')).status).toBe(404);
  });

  it('counts product events', async () => {
    const { db, base } = await start();
    db.recordEvent('room.created', 'v1', null);
    const res = (await (await admin(base, 'events?days=7')).json()) as {
      events: Array<{ type: string; count: number }>;
    };
    expect(res.events).toEqual([{ type: 'room.created', count: 1 }]);
  });
});
