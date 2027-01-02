import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '../../components/Button';
import { GoogleLogo } from '../../components/icons/GoogleLogo';
import { useConfig } from '../config/useConfig';
import { ApiError } from '../../services/api';
import { startGoogleSignIn } from '../../services/auth';
import { ConsentNotice } from './ConsentNotice';
import { stashOAuthNext } from './oauthNext';

/**
 * "Continue with Google" for Login and Register (P15 part 05), shown only while the `google_sign_in` flag is on. Keeps
 * the page's ?next for /auth/callback; a failure to leave for Google goes to `onError`, the page's own alert.
 */
export function GoogleSignInButton({
  onError,
  consent = false,
}: {
  onError: (message: string | null) => void;
  /** Login passes it: a first Google sign-in creates an account, so the policy is shown before it (Register has its own). */
  consent?: boolean;
}) {
  const on = useConfig().features.google_sign_in === true;
  const [params] = useSearchParams();
  const [leaving, setLeaving] = useState(false);
  if (!on) return null;

  async function start() {
    setLeaving(true);
    onError(null);
    stashOAuthNext(params.get('next'));
    try {
      // On success the page is leaving for Google: the button stays busy until it does.
      await startGoogleSignIn();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Something went wrong.');
      setLeaving(false);
    }
  }

  return (
    <>
      <div className="my-4 flex items-center gap-3 text-caption text-muted" aria-hidden>
        <span className="h-px flex-1 bg-line" />
        or
        <span className="h-px flex-1 bg-line" />
      </div>
      <Button
        variant="secondary"
        size="lg"
        fullWidth
        loading={leaving}
        iconLeft={<GoogleLogo className="h-5 w-5" />}
        onClick={() => void start()}
      >
        Continue with Google
      </Button>
      {consent && <ConsentNotice action="continuing with Google" />}
    </>
  );
}
