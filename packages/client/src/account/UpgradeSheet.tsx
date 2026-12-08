import {
  CHECKOUT_TERMS,
  PACKS,
  packWorthBuying,
  type PackId,
  type PuzzleOption,
} from '@split-signal/shared';
import { useEffect, useState } from 'react';
import type { AccountState } from '../game/reducer';
import type { GameActions } from '../game/useGame';
import { localPrice, loadPaddle, onPaddleEvent } from './paddle';
import { SignIn } from './SignIn';

/**
 * The packs: one-time purchases that unlock puzzles for the rooms you host. Prices come from Paddle
 * in the visitor's own currency; the terms must be ticked before checkout opens (and are stored
 * with the time, server-side). Paddle's overlay does the rest, and the webhook unlocks the pack
 * live. `wanted` preselects the pack a locked puzzle needs.
 */
export function UpgradeSheet({
  account,
  actions,
  wanted,
  onClose,
}: {
  account: AccountState;
  actions: GameActions;
  wanted?: PuzzleOption['pack'] | undefined;
  onClose: () => void;
}) {
  const { billing, user } = account;
  const owned = user?.packs ?? [];
  const forSale = PACKS.filter((p) => packWorthBuying(owned, p.id));
  const [choice, setChoice] = useState<PackId | null>(() => {
    const preferred = forSale.find((p) => p.id === wanted) ?? forSale[0];
    return preferred?.id ?? null;
  });
  const [agreed, setAgreed] = useState(false);
  const [prices, setPrices] = useState<Partial<Record<PackId, string>>>({});
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!billing) return;
    let cancelled = false;
    for (const pack of PACKS) {
      void localPrice(billing, pack.id).then(
        (p) => !cancelled && p && setPrices((all) => ({ ...all, [pack.id]: p })),
      );
    }
    return () => {
      cancelled = true;
    };
  }, [billing]);

  // The server said go: open Paddle's overlay.
  const { checkout } = account;
  useEffect(() => {
    if (!checkout || !billing) return;
    actions.checkoutHandled();
    void loadPaddle(billing).then((paddle) =>
      paddle.Checkout.open({
        items: [{ priceId: checkout.priceId, quantity: 1 }],
        customData: checkout.customData,
        settings: { displayMode: 'overlay', theme: 'dark', allowLogout: false },
      }),
    );
  }, [checkout, billing, actions]);

  useEffect(() => onPaddleEvent((name) => name === 'checkout.completed' && setDone(true)), []);

  const founder = owned.includes('founder');
  const chosen = PACKS.find((p) => p.id === choice && forSale.includes(p));
  return (
    <div className="overlay sheet-overlay" onClick={onClose}>
      <div
        className="card overlay-card upgrade"
        role="dialog"
        aria-label="Unlock more games"
        onClick={(e) => e.stopPropagation()}
      >
        <h3>Unlock more games</h3>
        {founder ? (
          <p>
            You&apos;re a Founder Supporter: every game, now and later, is unlocked in the rooms you
            host. Thank you!
          </p>
        ) : done ? (
          <p>Thanks! Your games unlock in a moment, as soon as the payment comes through.</p>
        ) : (
          <>
            <ul className="upgrade-points">
              <li>One payment, yours to keep. Not a subscription.</li>
              <li>Only the host needs it: friends play free.</li>
            </ul>
            <div className="packs" role="radiogroup" aria-label="Packs">
              {PACKS.map((pack) => {
                const have = owned.includes(pack.id);
                const selectable = !have && forSale.includes(pack);
                return (
                  <button
                    key={pack.id}
                    type="button"
                    role="radio"
                    aria-checked={choice === pack.id}
                    className={`pack${choice === pack.id ? ' chosen' : ''}${have ? ' owned' : ''}`}
                    disabled={!selectable}
                    onClick={() => setChoice(pack.id)}
                  >
                    <span className="pack-head">
                      <strong>{pack.name}</strong>
                      <span className="pack-price">
                        {have ? '✓ Yours' : (prices[pack.id] ?? pack.price)}
                      </span>
                    </span>
                    <span className="pack-blurb">{pack.blurb}</span>
                    {pack.id === 'founder' && owned.includes('starter') && (
                      <span className="small muted">Adds every game made after launch.</span>
                    )}
                  </button>
                );
              })}
            </div>
            {!user ? (
              <>
                <p className="small muted">Sign in first, so your games go with your account.</p>
                <SignIn account={account} actions={actions} text="continue_with" />
              </>
            ) : !billing ? (
              <p className="small muted">Payments aren&apos;t open yet. Check back soon.</p>
            ) : (
              chosen && (
                <>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={agreed}
                      onChange={(e) => setAgreed(e.target.checked)}
                    />
                    <span>
                      {CHECKOUT_TERMS} See the <a href="/refunds/">refund policy</a> and{' '}
                      <a href="/terms/">terms</a>.
                    </span>
                  </label>
                  <button
                    disabled={!agreed}
                    onClick={() => {
                      actions.track('upgrade.checkout');
                      actions.checkout(chosen.id);
                    }}
                  >
                    Buy {chosen.name} · {prices[chosen.id] ?? chosen.price}
                  </button>
                  <p className="small muted">
                    Payments are handled by Paddle, so your card statement will show Paddle next to
                    Split Signal.
                  </p>
                </>
              )
            )}
          </>
        )}
        <button className="link" onClick={onClose}>
          {founder || done ? 'Close' : 'Not now'}
        </button>
      </div>
    </div>
  );
}
