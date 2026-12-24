import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { Button } from '../components/Button';
import { IconButton } from '../components/IconButton';
import { Input } from '../components/Input';
import { AuthCard } from '../features/auth/AuthCard';
import { FORGOT_DRAFT_KEY, useAuthStore } from '../features/auth/authStore';
import { useAuthRedirect } from '../features/auth/useAuthRedirect';
import {
  errorOnBlur,
  errorOnChange,
  validateCode,
  validateEmail,
  validatePassword,
} from '../features/auth/validation';
import { useSessionDraft } from '../lib/sessionDraft';
import { ApiError } from '../services/api';
import { requestPasswordReset, verifyResetCode, type PasswordReset } from '../services/auth';

const message = (err: unknown) => (err instanceof ApiError ? err.message : 'Something went wrong.');

/**
 * Forgot password (P15 PR 02), in three steps on one page: the email, then the emailed code, then (once the code is
 * proved) the new password (the user, 22 December 2026: a wrong code is said before a password is typed). A code rather
 * than a link, so it works when the mail is read on another device. Login hands over the typed email in router state,
 * never the URL. Open to a signed-in person too: the "your password was changed" email links here.
 */
export function ForgotPasswordPage() {
  const login = useAuthStore((s) => s.login);
  const redirectAfterAuth = useAuthRedirect();
  const location = useLocation();
  const handed = (location.state as { email?: string } | null)?.email ?? '';

  const [email, setEmail] = useState(handed);
  // The address the code went to, kept in this tab (never the code or a password): opening the mail app on a phone
  // often reloads the page, which lost the code step (/break, 23 December 2026). Cleared on sign-in and sign-out.
  const [draft, updateDraft, clearDraft] = useSessionDraft(FORGOT_DRAFT_KEY, { sentTo: '' });
  const sentTo = draft.sentTo || null;
  const setSentTo = (address: string | null) =>
    address ? updateDraft({ sentTo: address }) : clearDraft();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; code?: string; password?: string }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // The proved code: its session sets the password. Ended if the person leaves before (or the page goes away).
  const [reset, setReset] = useState<PasswordReset | null>(null);
  useEffect(() => () => reset?.end(), [reset]);
  // "Back to sign in" stays open while a code is checked: a code proved after the page went is ended, not kept.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The code is spent once the password is set: a sign-in that fails after it is retried alone.
  const [passwordSet, setPasswordSet] = useState(false);

  async function sendCode(event?: FormEvent) {
    event?.preventDefault();
    const emailError = validateEmail(email);
    setErrors({ email: emailError });
    if (emailError) return;
    setSubmitting(true);
    setServerError(null);
    try {
      await requestPasswordReset(email.trim());
      setSentTo(email.trim());
      setCode('');
    } catch (err) {
      setServerError(message(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function checkCode(event: FormEvent) {
    event.preventDefault();
    if (!sentTo) return;
    const codeError = validateCode(code);
    setErrors({ code: codeError });
    if (codeError) return;
    setSubmitting(true);
    setServerError(null);
    try {
      const proved = await verifyResetCode(sentTo, code.trim());
      if (mounted.current) setReset(proved);
      else proved.end();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CODE_INVALID') setErrors({ code: err.message });
      else setServerError(message(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function choosePassword(event: FormEvent) {
    event.preventDefault();
    if (!sentTo || !reset) return;
    const passwordError = validatePassword(password);
    setErrors({ password: passwordError });
    if (passwordError) return;
    setSubmitting(true);
    setServerError(null);
    let set = passwordSet;
    try {
      if (!set) {
        await reset.setPassword(password);
        set = true;
        setPasswordSet(true);
      }
      const signedIn = await login(sentTo, password);
      // Spent: a signed-in person's login keeps the user, so the auth store's own clearing may not run (review of 348).
      clearDraft();
      redirectAfterAuth(signedIn);
    } catch (err) {
      if (set) setServerError(`Your new password is set, but signing in failed. ${message(err)}`);
      else setServerError(message(err));
      setSubmitting(false);
    }
  }

  // Back to the email step for a fresh code: the proved one (if any) is ended.
  function startOver() {
    setReset(null);
    setSentTo(null);
    setCode('');
    setPassword('');
    setErrors({});
    setServerError(null);
  }

  if (!sentTo) {
    return (
      <AuthCard
        title="Forgot your password?"
        subtitle="We'll email you a code to choose a new one."
        error={serverError}
        secondary={{ label: 'Back to sign in', to: '/login' }}
        backTo="/login"
      >
        <form onSubmit={sendCode} noValidate className="space-y-4">
          <Input
            label="Email"
            type="email"
            name="email"
            autoComplete="email"
            inputMode="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setErrors(errorOnChange('email', validateEmail(e.target.value)));
            }}
            onBlur={() => setErrors(errorOnBlur('email', validateEmail(email)))}
            error={errors.email}
          />
          <Button type="submit" size="lg" fullWidth loading={submitting} className="mt-2">
            Send code
          </Button>
        </form>
      </AuthCard>
    );
  }

  if (!reset) {
    return (
      <AuthCard
        title="Check your email"
        subtitle={`If an account uses ${sentTo}, we've sent it a code. It can take a minute to arrive.`}
        error={serverError}
        secondary={{ label: 'Back to sign in', to: '/login' }}
        backTo="/login"
      >
        <form onSubmit={checkCode} noValidate className="space-y-4">
          <Input
            label="Code"
            name="code"
            autoComplete="one-time-code"
            inputMode="numeric"
            placeholder="123456"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setErrors(errorOnChange('code', validateCode(e.target.value)));
            }}
            onBlur={() => setErrors(errorOnBlur('code', validateCode(code)))}
            error={errors.code}
            disabled={submitting}
          />
          <Button type="submit" size="lg" fullWidth loading={submitting} className="mt-2">
            Verify code
          </Button>
          <Button type="button" variant="ghost" fullWidth disabled={submitting} onClick={startOver}>
            Send a new code
          </Button>
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Choose a new password"
      subtitle={`For ${sentTo}. You'll be signed in with it.`}
      error={serverError}
      secondary={{ label: 'Back to sign in', to: '/login' }}
      backTo="/login"
    >
      <form onSubmit={choosePassword} noValidate className="space-y-4">
        <div className="relative">
          <Input
            label="New password"
            type={showPassword ? 'text' : 'password'}
            name="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setErrors(errorOnChange('password', validatePassword(e.target.value)));
            }}
            onBlur={() => setErrors(errorOnBlur('password', validatePassword(password)))}
            error={errors.password}
            disabled={submitting || passwordSet}
            className="[&_input]:pr-12"
          />
          <IconButton
            label={showPassword ? 'Hide password' : 'Show password'}
            onClick={() => setShowPassword((v) => !v)}
            className="absolute right-1 top-[26px]"
            icon={
              showPassword ? (
                <EyeOff className="h-5 w-5" aria-hidden />
              ) : (
                <Eye className="h-5 w-5" aria-hidden />
              )
            }
          />
        </div>
        <Button type="submit" size="lg" fullWidth loading={submitting} className="mt-2">
          {passwordSet ? 'Sign in' : 'Set password and sign in'}
        </Button>
        <Button
          type="button"
          variant="ghost"
          fullWidth
          disabled={submitting || passwordSet}
          onClick={startOver}
        >
          Start again with a new code
        </Button>
      </form>
    </AuthCard>
  );
}
