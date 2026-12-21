import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, ButtonLink } from '../components/Button';
import { Skeleton } from '../components/Skeleton';
import { AuthCard } from '../features/auth/AuthCard';
import { currentSessionEpoch, useAuthStore } from '../features/auth/authStore';
import { takeOAuthNext } from '../features/auth/oauthNext';
import { homeHere } from '../features/auth/useAuthRedirect';
import { ApiError } from '../services/api';
import { finishGoogleSignIn, markEmailVerified } from '../services/auth';
import type { User } from '../types/api';

const message = (err: unknown) => (err instanceof ApiError ? err.message : 'Something went wrong.');

/**
 * A Google code can be spent once: StrictMode's second effect, or a retry after the proof step failed, gets the same
 * sign-in instead of spending it again.
 */
const signIns = new Map<string, Promise<User>>();

function signInOnce(code: string, adopt: (accessToken: string) => Promise<User>): Promise<User> {
  let run = signIns.get(code);
  if (!run) {
    run = finishGoogleSignIn(code).then((session) => adopt(session.access_token));
    signIns.set(code, run);
  }
  return run;
}

/**
 * Where Google sends the person back (P15 part 05): spends `?code=` for a session, marks the email proved (the
 * session's `oauth`), then goes where the sign-in page was headed (oauthNext). Google's own refusal arrives as
 * `?error_description=`.
 */
export function AuthCallbackPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const adoptSession = useAuthStore((s) => s.adoptSession);
  const setProfile = useAuthStore((s) => s.setProfile);
  const code = params.get('code');
  const denied =
    params.get('error_description') ??
    params.get('error') ??
    (code ? null : 'This sign-in link is incomplete.');
  // retry: only the proof step failed; the person is signed in and it can run again.
  const [failure, setFailure] = useState<{ message: string; retry: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (denied || !code) return;
    let live = true;
    void (async () => {
      let user: User;
      try {
        user = await signInOnce(code, adoptSession);
      } catch (err) {
        if (live) setFailure({ message: message(err), retry: false });
        return;
      }
      if (!live) return;
      const epoch = currentSessionEpoch();
      try {
        const { user: proved } = await markEmailVerified();
        setProfile(proved, epoch);
        user = proved;
      } catch (err) {
        // Google did not vouch for this address: the account is signed in, just not verified.
        if (!(err instanceof ApiError && err.code === 'EMAIL_PROOF_INVALID')) {
          if (live) setFailure({ message: message(err), retry: true });
          return;
        }
      }
      if (live) navigate(takeOAuthNext() ?? homeHere(user), { replace: true });
    })();
    return () => {
      live = false;
    };
  }, [code, denied, attempt, adoptSession, setProfile, navigate]);

  const error = denied ?? failure?.message ?? null;
  return (
    <AuthCard
      title={error ? "We couldn't sign you in" : 'Signing you in…'}
      subtitle={error ? 'Try again, or sign in another way.' : 'One moment.'}
      error={error}
      backTo="/login"
    >
      {error ? (
        <div className="space-y-2">
          {failure?.retry && (
            <Button
              size="lg"
              fullWidth
              onClick={() => {
                setFailure(null);
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </Button>
          )}
          <ButtonLink to="/login" size="lg" fullWidth variant="secondary">
            Back to sign in
          </ButtonLink>
        </div>
      ) : (
        <Skeleton className="h-12 w-full" />
      )}
    </AuthCard>
  );
}
