import { useState } from 'react';
import type { AccountState } from '../game/reducer';
import type { GameActions } from '../game/useGame';
import { AccountDialog } from './AccountDialog';
import { SignIn } from './SignIn';

/** Sign-in in the top bar, then the account menu. Hidden on servers without sign-in. */
export function AccountMenu({
  account,
  actions,
  onUpgrade,
}: {
  account: AccountState;
  actions: GameActions;
  onUpgrade: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [showAccount, setShowAccount] = useState(false);

  if (!account.user)
    return <SignIn account={account} actions={actions} size="small" text="signin" />;

  return (
    <div className="account">
      <button
        className="secondary account-button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {account.user.name}
        {account.user.packs.length > 0 && (
          <span className="pro-tag">
            {account.user.packs.includes('founder') ? 'Founder' : 'Starter'}
          </span>
        )}
      </button>
      {open && (
        <div className="account-menu" role="menu">
          <button
            role="menuitem"
            className="link"
            onClick={() => {
              setOpen(false);
              setShowAccount(true);
              actions.loadStats();
            }}
          >
            Account and stats
          </button>
          {!account.user.packs.includes('founder') && account.paywall && (
            <button
              role="menuitem"
              className="link"
              onClick={() => {
                setOpen(false);
                onUpgrade();
              }}
            >
              Unlock more games
            </button>
          )}
          <button
            role="menuitem"
            className="link"
            onClick={() => {
              setOpen(false);
              actions.signOut();
            }}
          >
            Sign out
          </button>
        </div>
      )}
      {showAccount && (
        <AccountDialog
          account={account}
          actions={actions}
          onClose={() => setShowAccount(false)}
          onUpgrade={() => {
            setShowAccount(false);
            onUpgrade();
          }}
        />
      )}
    </div>
  );
}
