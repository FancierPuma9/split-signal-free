import { createHmac, timingSafeEqual } from 'node:crypto';
import type { BillingConfig, PackId } from '@split-signal/shared';
import type { StatsDb } from '../stats/stats-db';

/**
 * Payments through Paddle, the merchant of record: Paddle sells the packs (one-time purchases; tax,
 * fraud screening, disputes, receipts), and tells the game what happened through signed webhooks.
 * The game only keeps which packs an account owns, a payments log, and the records a dispute
 * needs. Build against the sandbox (PADDLE_ENV=sandbox) until the seller account is approved.
 */
export interface PaddleConfig extends BillingConfig {
  apiKey: string;
  webhookSecret: string;
}

/** Signatures older than this are refused (replays). */
const SIGNATURE_TOLERANCE_MS = 5 * 60_000;

/**
 * Checks a Paddle-Signature header ("ts=1671552777;h1=<hex>", maybe with several h1 while a secret
 * rotates): an HMAC-SHA256 of "<ts>:<raw body>" with the endpoint's secret.
 */
export function verifySignature(
  rawBody: string,
  header: string | undefined,
  secret: string,
  now: number,
): boolean {
  if (!header) return false;
  const parts = header.split(';').map((p) => p.split('='));
  const ts = parts.find(([k]) => k === 'ts')?.[1];
  const signatures = parts.filter(([k]) => k === 'h1').map(([, v]) => v ?? '');
  if (!ts || signatures.length === 0 || !/^\d+$/.test(ts)) return false;
  if (Math.abs(now - Number(ts) * 1000) > SIGNATURE_TOLERANCE_MS) return false;
  const expected = createHmac('sha256', secret).update(`${ts}:${rawBody}`).digest();
  return signatures.some((sig) => {
    const given = Buffer.from(sig, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

interface TransactionData {
  id?: string;
  status?: string;
  customer_id?: string;
  custom_data?: { userId?: unknown } | null;
  currency_code?: string;
  items?: Array<{ price?: { id?: string } | null; price_id?: string }>;
  details?: {
    totals?: { total?: string; currency_code?: string };
    line_items?: Array<{ price_id?: string }>;
  };
}

interface AdjustmentData {
  action?: string;
  status?: string;
  /** full or partial (refunds). */
  type?: string;
  transaction_id?: string;
  customer_id?: string;
}

export interface PaddleEvent {
  event_id: string;
  event_type: string;
  /** ISO time; Paddle can deliver events out of order. */
  occurred_at?: string;
  data: unknown;
}

export class Billing {
  private readonly api: string;

  constructor(
    private readonly config: PaddleConfig,
    private readonly db: StatsDb,
    private readonly fetchFn: typeof globalThis.fetch = globalThis.fetch.bind(globalThis),
    private readonly now: () => number = Date.now,
  ) {
    this.api =
      config.environment === 'production'
        ? 'https://api.paddle.com'
        : 'https://sandbox-api.paddle.com';
  }

  /** What the client needs to open checkout. */
  get clientConfig(): BillingConfig {
    const { environment, clientToken, prices } = this.config;
    return { environment, clientToken, prices };
  }

  /** The Paddle price id for a pack. */
  priceFor(pack: PackId): string {
    return this.config.prices[pack];
  }

  verify(rawBody: string, header: string | undefined): boolean {
    return verifySignature(rawBody, header, this.config.webhookSecret, this.now());
  }

  /**
   * Applies one webhook event. Returns the account it changed (for pushing its new packs to the
   * player), or null. Repeats of an event (Paddle retries) are ignored.
   */
  handle(event: PaddleEvent): string | null {
    if (!this.db.firstSighting(event.event_id, event.event_type)) return null;
    const type = event.event_type;
    if (type === 'transaction.completed') return this.transaction(event.data as TransactionData);
    if (type === 'adjustment.created' || type === 'adjustment.updated') {
      return this.adjustment(event.data as AdjustmentData);
    }
    return null;
  }

  /** The account a transaction is for: its custom data first, then its Paddle customer. */
  private userFor(customData: { userId?: unknown } | null | undefined, customer?: string) {
    const fromData = customData?.userId;
    if (typeof fromData === 'string' && this.db.user(fromData)) return fromData;
    if (customer) return this.db.billingByCustomer(customer)?.userId ?? null;
    return null;
  }

  /** The pack a Paddle price sells, if it's one of ours. */
  private packOf(priceId: string | undefined): PackId | null {
    if (!priceId) return null;
    const found = (Object.entries(this.config.prices) as Array<[PackId, string]>).find(
      ([, id]) => id === priceId,
    );
    return found?.[0] ?? null;
  }

  /**
   * A completed purchase: records the payment and grants the packs whose prices it contains (the
   * price decides the pack, never the custom data).
   */
  private transaction(data: TransactionData): string | null {
    if (!data.id) return null;
    const userId = this.userFor(data.custom_data, data.customer_id);
    this.db.recordPayment({
      userId,
      transactionId: data.id,
      amount: data.details?.totals?.total ?? '0',
      currency: data.details?.totals?.currency_code ?? data.currency_code ?? '',
      status: data.status ?? 'completed',
    });
    if (!userId) return null;
    if (data.customer_id) this.db.setCustomer(userId, data.customer_id);
    const priceIds = [
      ...(data.items ?? []).map((item) => item.price?.id ?? item.price_id),
      ...(data.details?.line_items ?? []).map((line) => line.price_id),
    ];
    const packs = new Set(priceIds.map((id) => this.packOf(id)).filter((p) => p !== null));
    // One purchase row per transaction: a transaction with several packs records the best one.
    const pack = packs.has('founder') ? 'founder' : packs.has('starter') ? 'starter' : null;
    if (!pack) return null;
    // A retried webhook carries the same transaction: nothing new to grant.
    return this.db.grantPack(userId, pack, 'paddle', data.id) ? userId : null;
  }

  /**
   * A full refund or a chargeback takes back the pack it paid for and flags the account (it can't
   * buy again until support lifts it). A chargeback warning only flags; partial refunds keep the
   * pack.
   */
  private adjustment(data: AdjustmentData): string | null {
    const approved = data.status === 'approved';
    const refund = data.action === 'refund' && approved && data.type !== 'partial';
    const chargeback = data.action === 'chargeback';
    const warning = data.action === 'chargeback_warning';
    if (!refund && !chargeback && !warning) return null;
    const revoked =
      (refund || chargeback) && data.transaction_id
        ? this.db.revokePurchase(data.transaction_id)
        : null;
    const userId = revoked ?? this.userFor(null, data.customer_id);
    if (userId) this.db.flag(userId);
    return userId;
  }

  /** A link to Paddle's customer portal (receipts), or null if the account has never paid. */
  async portalUrl(userId: string): Promise<string | null> {
    const billing = this.db.billing(userId);
    if (!billing?.customerId) return null;
    const result = await this.call(`/customers/${billing.customerId}/portal-sessions`, {});
    const url = (result as { data?: { urls?: { general?: { overview?: unknown } } } }).data?.urls
      ?.general?.overview;
    return typeof url === 'string' ? url : null;
  }

  private async call(path: string, body: unknown): Promise<unknown> {
    const response = await this.fetchFn(`${this.api}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Paddle answered ${response.status} for ${path}`);
    return response.json();
  }
}

/** Paddle from the environment, or null when payments aren't set up. */
export function paddleFromEnv(env: NodeJS.ProcessEnv): PaddleConfig | null {
  const {
    PADDLE_API_KEY,
    PADDLE_WEBHOOK_SECRET,
    PADDLE_CLIENT_TOKEN,
    PADDLE_PRICE_STARTER,
    PADDLE_PRICE_FOUNDER,
  } = env;
  if (
    !PADDLE_API_KEY ||
    !PADDLE_WEBHOOK_SECRET ||
    !PADDLE_CLIENT_TOKEN ||
    !PADDLE_PRICE_STARTER ||
    !PADDLE_PRICE_FOUNDER
  ) {
    return null;
  }
  return {
    environment: env.PADDLE_ENV === 'production' ? 'production' : 'sandbox',
    apiKey: PADDLE_API_KEY,
    webhookSecret: PADDLE_WEBHOOK_SECRET,
    clientToken: PADDLE_CLIENT_TOKEN,
    prices: { starter: PADDLE_PRICE_STARTER, founder: PADDLE_PRICE_FOUNDER },
  };
}
