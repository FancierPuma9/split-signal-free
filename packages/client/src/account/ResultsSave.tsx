import { useEffect, useRef } from 'react';
import { canSignIn, type AccountState } from '../game/reducer';
import type { GameActions } from '../game/useGame';
import { SignIn } from './SignIn';

/**
 * Under the final results: "saved to your stats" for signed-in players, and an offer (never a
 * requirement) for guests to sign in and keep this match's results.
 */
export function ResultsSave({ account, actions }: { account: AccountState; actions: GameActions }) {
  const { results, user } = account;
  const prompted = useRef(false);
  const status = results?.status;

  // Count the prompt being shown, and a guest who signs in from it.
  useEffect(() => {
    if (status === 'unsaved' && !user && !prompted.current) {
      prompted.current = true;
      actions.track('signin.prompted');
    }
    if (status === 'saved' && prompted.current) {
      prompted.current = false;
      actions.track('signin.accepted');
    }
  }, [status, user, actions]);

  if (!canSignIn(account) || !results) return null;
  if (results.status === 'saved') {
    return <p className="results-save saved">✓ Saved to your stats</p>;
  }
  if (user) return null; // Claiming is under way.
  return (
    <div className="results-save">
      <span>Save your stats and personal bests: sign in with Google.</span>
      <SignIn account={account} actions={actions} text="continue_with" />
    </div>
  );
}
