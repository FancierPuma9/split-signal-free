import { useState, type FormEvent } from 'react';
import type { AccountState } from '../game/reducer';
import type { GameActions } from '../game/useGame';
import { GoogleSignIn } from './GoogleSignIn';

/**
 * The way to sign in on this server: Google's button, or a name where dev sign-in is on (it wins
 * there, so one machine can try several accounts). Renders nothing where there's no sign-in at all.
 */
export function SignIn({
  account,
  actions,
  size = 'medium',
  text = 'signin_with',
}: {
  account: AccountState;
  actions: GameActions;
  size?: 'small' | 'medium' | 'large';
  text?: 'signin_with' | 'signin' | 'continue_with';
}) {
  const [name, setName] = useState('');
  if (account.googleClientId && !account.devLogin) {
    return (
      <GoogleSignIn
        clientId={account.googleClientId}
        onCredential={actions.signInWithGoogle}
        size={size}
        text={text}
      />
    );
  }
  if (!account.devLogin) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) actions.devSignIn(name.trim());
  };
  return (
    <form className="dev-signin" onSubmit={submit}>
      <input
        aria-label="Dev account name"
        placeholder="Dev account"
        value={name}
        maxLength={24}
        onChange={(e) => setName(e.target.value)}
      />
      <button type="submit" className="secondary" disabled={!name.trim()}>
        Dev sign-in
      </button>
    </form>
  );
}
