import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ButtonLink } from '../components/Button';
import { Skeleton } from '../components/Skeleton';
import { AuthCard } from '../features/auth/AuthCard';
import { useAuthStore } from '../features/auth/authStore';
import { takeOAuthNext } from '../features/auth/oauthNext';
import { homeHere } from '../features/auth/useAuthRedirect';
import { ApiError } from '../services/api';
import { finishGoogleSignIn } from '../services/auth';
import type { User } from '../types/api';

const message = (err: unknown) => (err instanceof ApiError ? err.message : 'Something went wrong.');

/**
 * Google's refusal in our own words. The query string is anyone's to write, so its free text is never shown: a crafted
 * link would otherwise put an attacker's sentence on this origin as our error (security scan 27 December 2026, F13).
 */
const denialMessage = (error: string | null) =>
  error === 'access_denied'
    ? 'Google sign-in was cancelled.'
    : 'Google could not sign you in. Please try again.';

/** A Google code can be spent once: StrictMode's second effect gets the same sign-in instead of spending it again. */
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
 * Where Google sends the person back (P15 part 05): spends `?code=` for a session, then goes where the sign-in page was
 * headed (oauthNext). The email is already marked verified by then: the database does it when Google links the
 * identity, before the session is issued, so the profile adoptSession reads says so. Google's own refusal arrives as
 * `?error=` (shown as one of our fixed messages).
 */
export function AuthCallbackPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const adoptSession = useAuthStore((s) => s.adoptSession);
  const code = params.get('code');
  const refused = params.has('error') || params.has('error_description');
  const denied = refused
    ? denialMessage(params.get('error'))
    : code
      ? null
      : 'This sign-in link is incomplete.';
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (denied || !code) return;
    let live = true;
    void (async () => {
      let user: User;
      try {
        user = await signInOnce(code, adoptSession);
      } catch (err) {
        if (live) setFailure(message(err));
        return;
      }
      if (live) navigate(takeOAuthNext() ?? homeHere(user), { replace: true });
    })();
    return () => {
      live = false;
    };
  }, [code, denied, adoptSession, navigate]);

  const error = denied ?? failure;
  return (
    <AuthCard
      title={error ? "We couldn't sign you in" : 'Signing you in…'}
      subtitle={error ? 'Try again, or sign in another way.' : 'One moment.'}
      error={error}
      backTo="/login"
    >
      {error ? (
        <ButtonLink to="/login" size="lg" fullWidth variant="secondary">
          Back to sign in
        </ButtonLink>
      ) : (
        <Skeleton className="h-12 w-full" />
      )}
    </AuthCard>
  );
}
