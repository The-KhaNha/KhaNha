import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { Button } from '../components/Button';
import { IconButton } from '../components/IconButton';
import { Input } from '../components/Input';
import { AuthCard } from '../features/auth/AuthCard';
import { GoogleSignInButton } from '../features/auth/GoogleSignInButton';
import { REGISTER_DRAFT_KEY, selectUser, useAuthStore } from '../features/auth/authStore';
import { homeHere, useAuthRedirect } from '../features/auth/useAuthRedirect';
import { errorOnBlur, errorOnChange, validateEmail } from '../features/auth/validation';
import { saveSessionDraft } from '../lib/sessionDraft';
import { ApiError } from '../services/api';

export function LoginPage() {
  const user = useAuthStore(selectUser);
  const login = useAuthStore((s) => s.login);
  const redirectAfterAuth = useAuthRedirect();
  const [params] = useSearchParams();
  const location = useLocation();
  // next may carry its own query (`/checkout?…`), so compare the path only.
  const forCheckout = params.get('next')?.split('?')[0] === '/checkout';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [wrongCredentials, setWrongCredentials] = useState(false);

  if (user) return <Navigate to={homeHere(user)} replace />;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const nextErrors = {
      email: validateEmail(email),
      password: password ? undefined : 'Please enter your password.',
    };
    setErrors(nextErrors);
    if (nextErrors.email || nextErrors.password) return;

    setSubmitting(true);
    setServerError(null);
    setWrongCredentials(false);
    try {
      const signedIn = await login(email.trim(), password);
      redirectAfterAuth(signedIn);
    } catch (err) {
      // An unknown email and a wrong password answer alike, so one hint covers both: this may be a first visit.
      setWrongCredentials(err instanceof ApiError && err.code === 'INVALID_CREDENTIALS');
      setServerError(err instanceof ApiError ? err.message : 'Something went wrong.');
      setSubmitting(false);
    }
  }

  return (
    <AuthCard
      title={forCheckout ? 'Sign in or create an account to place your order' : 'Welcome back'}
      subtitle={
        forCheckout
          ? 'Your cart is kept while you do.'
          : 'Sign in to track orders and check out faster.'
      }
      error={serverError}
      secondary={{
        label: wrongCredentials ? 'New here? Create an account' : 'Create an account',
        to: '/register',
        onClick: () => {
          const typed = email.trim();
          // Only the email goes to sign-up, through this tab's session draft: never the URL, never a server lookup.
          if (wrongCredentials && typed) saveSessionDraft(REGISTER_DRAFT_KEY, { email: typed });
        },
      }}
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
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
        <div className="relative">
          <Input
            label="Password"
            type={showPassword ? 'text' : 'password'}
            name="password"
            autoComplete="current-password"
            placeholder="Your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={errors.password}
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
        <div className="flex justify-end">
          {/* ?next survives the reset; the typed email goes in router state, never the URL. */}
          <Link
            to={{ pathname: '/forgot-password', search: location.search }}
            state={{ email: email.trim() }}
            className="-my-2 inline-flex min-h-11 items-center rounded-full px-2 text-sm font-semibold text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            Forgot password?
          </Link>
        </div>
        <Button type="submit" size="lg" fullWidth loading={submitting} className="mt-2">
          Sign in
        </Button>
      </form>
      <GoogleSignInButton onError={setServerError} consent />
    </AuthCard>
  );
}
