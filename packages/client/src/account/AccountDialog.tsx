import {
  MAX_NAME_LENGTH,
  packById,
  type AccountStats,
  type PersonalBest,
} from '@split-signal/shared';
import { useEffect, useRef, useState } from 'react';
import type { AccountState } from '../game/reducer';
import type { GameActions } from '../game/useGame';
import { formatTime } from '../puzzle/useCountdown';

function best(b: PersonalBest): string {
  if (b.fastestMs !== undefined) return `${formatTime(b.fastestMs)} fastest`;
  if (b.fewestMoves !== undefined) {
    return `${b.fewestMoves} ${b.fewestMoves === 1 ? 'move' : 'moves'}`;
  }
  if (b.mostPoints !== undefined) return `${b.mostPoints} pts`;
  return '—';
}

/**
 * The account page: display name, the packs you own (with Receipts, which opens Paddle's portal),
 * stats and personal bests, and deleting the account.
 */
export function AccountDialog({
  account,
  actions,
  onClose,
  onUpgrade,
}: {
  account: AccountState;
  actions: GameActions;
  onClose: () => void;
  onUpgrade: () => void;
}) {
  const user = account.user;
  const [name, setName] = useState(user?.name ?? '');
  const [confirming, setConfirming] = useState(false);
  // Opened from the click (so it isn't blocked as a pop-up), pointed at the portal when it arrives.
  const portalWindow = useRef<Window | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const { portal } = account;
  useEffect(() => {
    if (!portal) return;
    actions.portalHandled();
    if (portalWindow.current && !portalWindow.current.closed) {
      portalWindow.current.location.href = portal.url;
    } else {
      window.location.href = portal.url;
    }
    portalWindow.current = null;
  }, [portal, actions]);

  if (!user) return null;
  const stats: AccountStats | null = account.stats;
  const { packs } = user;
  const founder = packs.includes('founder');
  const trimmed = name.trim();

  return (
    <div className="overlay sheet-overlay" onClick={onClose}>
      <div
        className="card overlay-card stats-card account-card"
        role="dialog"
        aria-label="Your account"
        onClick={(e) => e.stopPropagation()}
      >
        <h3>Your account</h3>

        <form
          className="rename"
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmed && trimmed !== user.name) actions.rename(trimmed);
          }}
        >
          <label htmlFor="display-name">Display name</label>
          <div className="row-actions">
            <input
              id="display-name"
              value={name}
              maxLength={MAX_NAME_LENGTH}
              onChange={(e) => setName(e.target.value)}
            />
            <button className="secondary" disabled={!trimmed || trimmed === user.name}>
              Save
            </button>
          </div>
        </form>

        <section className="plan">
          <h4>Your games</h4>
          {founder ? (
            <p>
              <strong>{packById('founder').name}</strong> · every game, now and in the future. Thank
              you!
            </p>
          ) : packs.includes('starter') ? (
            <p>
              <strong>{packById('starter').name}</strong> · every game from launch. Founder
              Supporter adds every game made since.
            </p>
          ) : (
            <p>
              <strong>Free</strong> · host the free games; a pack unlocks the rest.
            </p>
          )}
          <div className="row-actions">
            {!founder && account.paywall && <button onClick={onUpgrade}>Unlock more games</button>}
            {packs.length > 0 && account.billing && (
              <button
                className="secondary"
                onClick={() => {
                  const opened = window.open('about:blank', '_blank');
                  if (opened) {
                    opened.document.title = 'Receipts';
                    opened.document.body.textContent = 'Opening your receipts…';
                    // If the link never comes (an error shows in the game instead), close it.
                    setTimeout(() => {
                      if (portalWindow.current === opened) {
                        opened.close();
                        portalWindow.current = null;
                      }
                    }, 15_000);
                  }
                  portalWindow.current = opened;
                  actions.openBillingPortal();
                }}
              >
                Receipts
              </button>
            )}
          </div>
        </section>

        <section>
          <h4>Stats</h4>
          {!stats ? (
            <p className="muted">Loading…</p>
          ) : (
            <>
              <div className="stat-tiles">
                <div>
                  <strong>{stats.matchesPlayed}</strong>
                  <span>matches</span>
                </div>
                <div>
                  <strong>{stats.matchesWon}</strong>
                  <span>won</span>
                </div>
                <div>
                  <strong>{stats.roundsWon}</strong>
                  <span>rounds won</span>
                </div>
              </div>
              {stats.bests.length === 0 ? (
                <p className="muted">
                  Finish a match while signed in to start keeping personal bests.
                </p>
              ) : (
                <table className="bests">
                  <thead>
                    <tr>
                      <th>Puzzle</th>
                      <th>Best</th>
                      <th>Played</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.bests.map((b) => (
                      <tr key={b.puzzleId}>
                        <td>{b.puzzleName}</td>
                        <td>{best(b)}</td>
                        <td>{b.plays}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </section>

        <p className="small muted">
          Your account keeps your Google account ID, your display name and your match results.{' '}
          <a href="/privacy/">Privacy policy</a>
        </p>
        <button className="secondary" onClick={onClose}>
          Close
        </button>
        {confirming ? (
          <div className="delete-confirm">
            <span>
              Delete your account and stats for good?
              {packs.length > 0 &&
                ' Your packs go with it: they can’t be moved to another account.'}
            </span>
            <button
              className="danger"
              onClick={() => {
                onClose();
                actions.deleteAccount();
              }}
            >
              Delete
            </button>
            <button className="link" onClick={() => setConfirming(false)}>
              Keep it
            </button>
          </div>
        ) : (
          <button className="link delete-account" onClick={() => setConfirming(true)}>
            Delete my account
          </button>
        )}
      </div>
    </div>
  );
}
