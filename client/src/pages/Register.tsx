import { useState, type FormEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { Button } from '../components/Button';
import { Input } from '../components/Input';
import { AuthCard } from '../features/auth/AuthCard';
import { GoogleSignInButton } from '../features/auth/GoogleSignInButton';
import { VerifyEmailSheet } from '../features/auth/VerifyEmailSheet';
import { REGISTER_DRAFT_KEY, selectUser, useAuthStore } from '../features/auth/authStore';
import { homeHere, useAuthRedirect } from '../features/auth/useAuthRedirect';
import {
  NAME_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  errorOnBlur,
  errorOnChange,
  validateEmail,
  validateName,
  validatePassword,
  validatePhone,
} from '../features/auth/validation';
import { ApiError } from '../services/api';
import type { User } from '../types/api';
import { useSessionDraft } from '../lib/sessionDraft';

type Field = 'name' | 'email' | 'phone' | 'password';
type FieldErrors = Partial<Record<Field, string>>;

const EMPTY_DRAFT = { name: '', email: '', phone: '' };
const FIELDS: readonly Field[] = ['name', 'email', 'phone', 'password'];
const isField = (value: string): value is Field => (FIELDS as readonly string[]).includes(value);

export function RegisterPage() {
  const user = useAuthStore(selectUser);
  const register = useAuthStore((s) => s.register);
  const redirectAfterAuth = useAuthRedirect();
  // Keeps ?next on the way between sign-in and sign-up, so a guest from checkout lands back there.
  const location = useLocation();

  // Name, email and phone survive a refresh or Back (sessionStorage, cleared on sign-in and sign-out by authStore);
  // the password never leaves memory.
  const [draft, updateDraft] = useSessionDraft(REGISTER_DRAFT_KEY, EMPTY_DRAFT);
  const [password, setPassword] = useState('');
  const values: Record<Field, string> = { ...draft, password };
  const [errors, setErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // The account just made: offered the email proof before the redirect (P15 part 03).
  const [created, setCreated] = useState<User | null>(null);

  // While submitting, the sign-up's own redirect (below) decides where to go, not this guard.
  if (user && !submitting) return <Navigate to={homeHere(user)} replace />;

  function leave(account: User) {
    // The sheet is closed (its history entry taken back) before the navigation, so Back does not land on it.
    flushSync(() => setCreated(null));
    redirectAfterAuth(account);
  }

  const validators: Record<Field, (value: string) => string | undefined> = {
    name: validateName,
    email: validateEmail,
    phone: validatePhone,
    password: validatePassword,
  };

  function update(field: Field, value: string) {
    if (field === 'password') setPassword(value);
    else updateDraft({ [field]: value });
    setErrors(errorOnChange(field, validators[field](value)));
  }

  function validateField(field: Field) {
    setErrors(errorOnBlur(field, validators[field](values[field])));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const nextErrors: FieldErrors = {
      name: validateName(values.name),
      email: validateEmail(values.email),
      phone: validatePhone(values.phone),
      password: validatePassword(values.password),
    };
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;

    setSubmitting(true);
    setServerError(null);
    try {
      const account = await register({
        name: values.name.trim(),
        email: values.email.trim(),
        password: values.password,
        phone: values.phone.trim(),
      });
      if (account.emailVerified) redirectAfterAuth(account);
      else setCreated(account);
    } catch (err) {
      // About one field (EMAIL_TAKEN, a bad phone): say it on that field, where the eye already is.
      const field = err instanceof ApiError ? err.details?.field : undefined;
      if (err instanceof ApiError && field && isField(field)) {
        setErrors((prev) => ({ ...prev, [field]: err.message }));
        document.querySelector<HTMLInputElement>(`input[name="${field}"]`)?.focus();
      } else {
        setServerError(err instanceof ApiError ? err.message : 'Something went wrong.');
      }
      setSubmitting(false);
    }
  }

  return (
    <AuthCard
      title="Create your account"
      subtitle="Order ahead and skip the queue in seconds."
      error={serverError}
      backTo={`/login${location.search}`}
      secondary={{ label: 'Already have an account? Sign in', to: '/login' }}
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <Input
          label="Name"
          name="name"
          autoComplete="name"
          placeholder="Your name"
          maxLength={NAME_MAX_LENGTH}
          value={values.name}
          onChange={(e) => update('name', e.target.value)}
          onBlur={() => validateField('name')}
          error={errors.name}
        />
        <Input
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          placeholder="you@example.com"
          value={values.email}
          onChange={(e) => update('email', e.target.value)}
          onBlur={() => validateField('email')}
          error={errors.email}
        />
        <Input
          label="Phone"
          type="tel"
          name="phone"
          autoComplete="tel"
          inputMode="tel"
          placeholder="98765 43210"
          value={values.phone}
          onChange={(e) => update('phone', e.target.value)}
          onBlur={() => validateField('phone')}
          error={errors.phone}
        />
        <Input
          label="Password"
          hint={`At least ${PASSWORD_MIN_LENGTH} characters`}
          type="password"
          name="password"
          autoComplete="new-password"
          placeholder="Create a password"
          value={values.password}
          onChange={(e) => update('password', e.target.value)}
          onBlur={() => validateField('password')}
          error={errors.password}
        />
        <Button type="submit" size="lg" fullWidth loading={submitting} className="mt-2">
          Create account
        </Button>
        {/* A sentence, never a ticked box: pressing the button is the consent (rule 4(9)). A new tab keeps the form. */}
        <p className="text-center text-caption text-muted">
          By signing up, you agree to our <ConsentLink to="/legal/terms">Terms of use</ConsentLink>{' '}
          and <ConsentLink to="/policies">order policies</ConsentLink>, and have read our{' '}
          <ConsentLink to="/legal/privacy">Privacy policy</ConsentLink>.
        </p>
      </form>
      <GoogleSignInButton onError={setServerError} />
      {created && (
        <VerifyEmailSheet
          email={created.email}
          intro="Your account is ready. Enter the code we email you, or do it later from your profile."
          onVerified={() => leave(created)}
          onClose={() => leave(created)}
        />
      )}
    </AuthCard>
  );
}

/** A link in the consent sentence. A new tab keeps what was typed in the form. */
function ConsentLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      target="_blank"
      className="inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
    >
      {children}
    </Link>
  );
}
