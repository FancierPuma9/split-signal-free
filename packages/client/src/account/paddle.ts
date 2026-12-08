import type { BillingConfig, PackId } from '@split-signal/shared';

/** The bits of Paddle.js v2 the game uses. */
interface PaddleJs {
  Environment: { set(environment: 'sandbox' | 'production'): void };
  Initialize(options: { token: string; eventCallback?: (event: { name?: string }) => void }): void;
  Checkout: {
    open(options: {
      items: Array<{ priceId: string; quantity: number }>;
      customData?: Record<string, string>;
      settings?: { displayMode?: 'overlay'; theme?: 'dark' | 'light'; allowLogout?: boolean };
    }): void;
  };
  PricePreview(request: { items: Array<{ priceId: string; quantity: number }> }): Promise<{
    data?: { details?: { lineItems?: Array<{ formattedTotals?: { total?: string } }> } };
  }>;
}

declare global {
  interface Window {
    Paddle?: PaddleJs;
  }
}

const SCRIPT = 'https://cdn.paddle.com/paddle/v2/paddle.js';
let loading: Promise<PaddleJs> | null = null;
let listeners = new Set<(name: string) => void>();

/** Loads and initializes Paddle.js once, the first time anything billing-related is shown. */
export function loadPaddle(config: BillingConfig): Promise<PaddleJs> {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => {
      const paddle = window.Paddle;
      if (!paddle) return reject(new Error('Paddle did not load'));
      if (config.environment === 'sandbox') paddle.Environment.set('sandbox');
      paddle.Initialize({
        token: config.clientToken,
        eventCallback: (event) => {
          if (event.name) for (const listener of listeners) listener(event.name);
        },
      });
      resolve(paddle);
    };
    script.onerror = () => {
      loading = null;
      reject(new Error('Could not load checkout'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** Calls back with Paddle checkout events ('checkout.completed', 'checkout.closed', ...). */
export function onPaddleEvent(listener: (name: string) => void): () => void {
  listeners = new Set(listeners).add(listener);
  return () => {
    listeners = new Set([...listeners].filter((l) => l !== listener));
  };
}

/** A pack's price in the visitor's own currency, as Paddle shows it (e.g. "€5.49"). */
export async function localPrice(config: BillingConfig, pack: PackId): Promise<string | null> {
  try {
    const paddle = await loadPaddle(config);
    const preview = await paddle.PricePreview({
      items: [{ priceId: config.prices[pack], quantity: 1 }],
    });
    return preview.data?.details?.lineItems?.[0]?.formattedTotals?.total ?? null;
  } catch {
    return null;
  }
}
