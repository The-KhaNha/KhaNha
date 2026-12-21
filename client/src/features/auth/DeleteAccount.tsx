import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { ApiError } from '../../services/api';
import { deleteMe } from '../../services/auth';
import { useAuthStore } from './authStore';

/** What the signed-out Profile reads (`state.accountDeleted`) to say the account is gone, not merely signed out. */
const ACCOUNT_DELETED_STATE = { accountDeleted: true } as const;

/**
 * The foot of Profile: "Delete account", asked once in a ConfirmSheet (ROADMAP P9.4, the Privacy policy's erasure).
 * A refusal (a live order, an open complaint, …) is the server's sentence, shown as is; the account stays.
 */
export function DeleteAccount() {
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await deleteMe();
      // The signed-out subscriber clears the cart, drafts and device push with the session.
      logout();
      navigate('/profile', { replace: true, state: ACCOUNT_DELETED_STATE });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
      setAsking(false);
      setBusy(false);
    }
  }

  return (
    <div className="text-center">
      <Button variant="ghost-danger" onClick={() => setAsking(true)}>
        Delete account
      </Button>
      {error && (
        <p role="alert" className="mt-1 text-sm font-semibold text-brand-700">
          {error}
        </p>
      )}
      {asking && (
        <ConfirmSheet
          title="Delete your account?"
          text="Your name, email and phone number are removed and you are signed out on every device. Past orders stay with the café without your details. This cannot be undone."
          confirmLabel="Delete account"
          busy={busy}
          onConfirm={confirm}
          onCancel={() => setAsking(false)}
        />
      )}
    </div>
  );
}
