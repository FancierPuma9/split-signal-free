import { useState } from 'react';

/**
 * Shown the first time someone signs in (creating an account). The checkbox is the standard
 * minimum for a general-audience game not aimed at children.
 */
export function AgeGate({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  const [checked, setChecked] = useState(false);
  return (
    <div className="overlay sheet-overlay" onClick={onCancel}>
      <div
        className="card overlay-card age-gate"
        role="dialog"
        aria-label="Create your account"
        onClick={(e) => e.stopPropagation()}
      >
        <h3>Create your account</h3>
        <label className="check">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          <span>I&apos;m 13 or older (16 or older if I live in the EU or the UK).</span>
        </label>
        <p className="small muted">
          Your account keeps your Google account ID, your display name and your match results.{' '}
          <a href="/privacy/" target="_blank" rel="noreferrer">
            Privacy policy
          </a>
          {' · '}
          <a href="/terms/" target="_blank" rel="noreferrer">
            Terms
          </a>
        </p>
        <div className="row-actions">
          <button className="secondary" onClick={onCancel}>
            Cancel
          </button>
          <button disabled={!checked} onClick={onConfirm}>
            Create account
          </button>
        </div>
      </div>
    </div>
  );
}
