import { CircleAlert } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { Sheet } from '../../components/Sheet';
import { ApiError } from '../../services/api';
import { confirmEmailChange, requestEmailChange } from '../../services/auth';
import { currentSessionEpoch, useAuthStore } from './authStore';
import { validateCode, validateEmail } from './validation';

const message = (err: unknown) => (err instanceof ApiError ? err.message : 'Something went wrong.');

type CodeField = 'current' | 'next';

/**
 * Changes the account's email (P15 part 04): the new address, then two emailed codes, one sent to each inbox; the
 * change lands once both are in. `onChanged` gets the new address once the profile has been read again; if that read
 * fails, Retry reads it again (the codes are spent and never sent twice). Mount it only while it is open.
 */
export function ChangeEmailSheet({
  email,
  onChanged,
  onClose,
}: {
  email: string;
  onChanged: (email: string) => void;
  onClose: () => void;
}) {
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const titleId = useId();
  const [value, setValue] = useState('');
  const [newEmail, setNewEmail] = useState<string | null>(null);
  const [codes, setCodes] = useState<Record<CodeField, string>>({ current: '', next: '' });
  // A code Supabase took is spent: a retry after the other one failed sends only that one.
  const [accepted, setAccepted] = useState<Record<CodeField, boolean>>({
    current: false,
    next: false,
  });
  const [errors, setErrors] = useState<{ email?: string } & Partial<Record<CodeField, string>>>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  // The change landed but the profile read after it failed: only that read is left to do.
  const [refreshFailed, setRefreshFailed] = useState(false);
  // The session the change was made under, so a retried read never lands on an account that signed in since.
  const changeEpoch = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function requestChange(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const typed = value.trim();
    const invalid =
      validateEmail(value) ??
      (typed.toLowerCase() === email.toLowerCase() ? 'That is already your email.' : undefined);
    setErrors({ email: invalid });
    setFailure(undefined);
    if (invalid) return;
    setBusy(true);
    try {
      await requestEmailChange(typed);
      if (!mounted.current) return;
      setNewEmail(typed);
      setCodes({ current: '', next: '' });
      setAccepted({ current: false, next: false });
    } catch (err) {
      if (!mounted.current) return;
      if (err instanceof ApiError && err.details?.field === 'email')
        setErrors({ email: err.message });
      else setFailure(message(err));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (busy || !newEmail) return;
    const nextErrors = {
      current: accepted.current ? undefined : validateCode(codes.current),
      next: accepted.next ? undefined : validateCode(codes.next),
    };
    setErrors(nextErrors);
    setFailure(undefined);
    if (nextErrors.current || nextErrors.next) return;
    setBusy(true);
    const epoch = currentSessionEpoch();
    const addressOf: Record<CodeField, string> = { current: email, next: newEmail };
    let landed = false;
    for (const field of ['current', 'next'] as const) {
      if (accepted[field]) continue;
      try {
        landed = await confirmEmailChange(addressOf[field], codes[field].trim());
        setAccepted((prev) => ({ ...prev, [field]: true }));
      } catch (err) {
        if (!mounted.current) return;
        if (err instanceof ApiError && err.code === 'CODE_INVALID')
          setErrors({ [field]: err.message });
        else setFailure(message(err));
        setBusy(false);
        return;
      }
    }
    changeEpoch.current = epoch;
    const refreshed = await refreshProfile(epoch);
    if (!mounted.current) return;
    if (landed) {
      if (refreshed) onChanged(newEmail);
      else {
        setRefreshFailed(true);
        setBusy(false);
      }
      return;
    }
    // Both codes taken yet no change: they were for an older request. Start again.
    setFailure('Those codes are for an earlier request. Send new codes.');
    setBusy(false);
  }

  async function retryRefresh() {
    if (busy || !newEmail) return;
    setBusy(true);
    const refreshed = await refreshProfile(changeEpoch.current);
    if (!mounted.current) return;
    if (refreshed) onChanged(newEmail);
    else setBusy(false);
  }

  const alert = failure && (
    <div
      role="alert"
      className="mt-4 flex items-start gap-2.5 rounded-2xl bg-brand-50 px-4 py-3 text-sm font-medium text-brand-700"
    >
      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span className="wrap-anywhere">{failure}</span>
    </div>
  );
  const cancel = (
    <Button
      size="lg"
      fullWidth
      variant="secondary"
      aria-disabled={busy || undefined}
      onClick={busy ? undefined : onClose}
    >
      Cancel
    </Button>
  );

  return (
    <Sheet
      labelledBy={titleId}
      onClose={onClose}
      locked={busy}
      className="max-h-[90dvh] overflow-y-auto"
    >
      <h2 id={titleId} className="text-title font-extrabold leading-tight">
        Change email
      </h2>
      {refreshFailed ? (
        <div className="mt-4">
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl bg-brand-50 px-4 py-3 text-sm font-medium text-brand-700"
          >
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>Your email changed, but we couldn't refresh your profile.</span>
          </div>
          <div className="mt-5 space-y-2 pb-2">
            <Button size="lg" fullWidth loading={busy} onClick={() => void retryRefresh()}>
              Retry
            </Button>
            <Button
              size="lg"
              fullWidth
              variant="secondary"
              aria-disabled={busy || undefined}
              onClick={busy ? undefined : onClose}
            >
              Close
            </Button>
          </div>
        </div>
      ) : newEmail === null ? (
        <form onSubmit={requestChange} noValidate className="mt-4">
          <p className="wrap-anywhere text-body text-muted">
            We'll send a code to {email} and another to the new address. You'll need both.
          </p>
          <Input
            data-autofocus
            className="mt-4"
            label="New email"
            type="email"
            name="email"
            autoComplete="email"
            inputMode="email"
            placeholder="you@example.com"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              if (errors.email) setErrors({ email: validateEmail(e.target.value) });
            }}
            error={errors.email}
          />
          {alert}
          <div className="mt-5 space-y-2 pb-2">
            <Button type="submit" size="lg" fullWidth loading={busy}>
              Send codes
            </Button>
            {cancel}
          </div>
        </form>
      ) : (
        <form onSubmit={confirm} noValidate className="mt-4 space-y-4">
          <p className="wrap-anywhere text-body text-muted">
            Both inboxes got a code. Enter both to move your account to {newEmail}.
          </p>
          {(['current', 'next'] as const).map((field) => (
            <Input
              key={field}
              data-autofocus={field === 'current' ? true : undefined}
              label={`Code sent to ${field === 'current' ? email : newEmail}`}
              name={`code-${field}`}
              autoComplete="one-time-code"
              inputMode="numeric"
              placeholder="123456"
              value={codes[field]}
              onChange={(e) => {
                setCodes((prev) => ({ ...prev, [field]: e.target.value }));
                if (errors[field])
                  setErrors((prev) => ({ ...prev, [field]: validateCode(e.target.value) }));
              }}
              hint={accepted[field] ? 'Accepted' : undefined}
              error={errors[field]}
              disabled={busy || accepted[field]}
            />
          ))}
          {alert}
          <div className="space-y-2 pb-2">
            <Button type="submit" size="lg" fullWidth loading={busy}>
              Change email
            </Button>
            <Button
              variant="ghost"
              fullWidth
              disabled={busy}
              onClick={() => {
                setNewEmail(null);
                setFailure(undefined);
                setErrors({});
              }}
            >
              Use a different address
            </Button>
            {cancel}
          </div>
        </form>
      )}
    </Sheet>
  );
}
