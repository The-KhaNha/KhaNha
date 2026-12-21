import { CircleAlert } from 'lucide-react';
import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { Sheet } from '../../components/Sheet';
import { ApiError } from '../../services/api';
import { sendEmailCode, verifyEmailCode } from '../../services/auth';
import { currentSessionEpoch, useAuthStore } from './authStore';
import { validateCode } from './validation';

/** How long "Send a new code" waits after a send: Supabase refuses a quicker one anyway (presentation constant). */
const RESEND_CODE_SECONDS = 60;

const message = (err: unknown) => (err instanceof ApiError ? err.message : 'Something went wrong.');

interface VerifyEmailSheetProps {
  email: string;
  title?: string;
  intro?: string;
  /** The proof landed and the stored profile says so. */
  onVerified: () => void;
  /** "Verify later", Back, or the backdrop. */
  onClose: () => void;
}

/**
 * Proves the account's inbox with an emailed 6-digit code (P15 part 03): sends one on open, then "Verify". Used by
 * Profile, straight after sign-up, and at checkout when ordering needs it. Mount it only while it is open.
 */
export function VerifyEmailSheet({
  email,
  title = 'Verify your email',
  intro,
  onVerified,
  onClose,
}: VerifyEmailSheetProps) {
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const titleId = useId();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  // StrictMode runs the mount effect twice: one email, not two (each send counts against Supabase's limit).
  const sentOnOpen = useRef(false);

  async function send() {
    setSending(true);
    setFailure(undefined);
    try {
      await sendEmailCode(email);
      if (!mounted.current) return;
      setSent(true);
      setSecondsLeft(RESEND_CODE_SECONDS);
    } catch (err) {
      if (mounted.current) setFailure(message(err));
    } finally {
      if (mounted.current) setSending(false);
    }
  }

  const sendOnOpen = useEffectEvent(() => void send());
  useEffect(() => {
    mounted.current = true;
    if (!sentOnOpen.current) {
      sentOnOpen.current = true;
      sendOnOpen();
    }
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const tick = window.setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(tick);
  }, [secondsLeft]);

  // The code is spent once it verified: a failed profile read is retried on its own, never with a new code.
  const verifiedEpoch = useRef<number | null>(null);
  const [refreshFailed, setRefreshFailed] = useState(false);

  /** Read again rather than store the answer: a phone saved meanwhile must not be overwritten. */
  async function readProfileThenFinish() {
    const ok = await refreshProfile(verifiedEpoch.current ?? currentSessionEpoch());
    if (!mounted.current) return;
    if (ok) {
      onVerified();
      return;
    }
    setRefreshFailed(true);
    setBusy(false);
  }

  async function retryRefresh() {
    if (busy) return;
    setBusy(true);
    await readProfileThenFinish();
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const invalid = validateCode(code);
    setError(invalid);
    setFailure(undefined);
    if (invalid) return;
    setBusy(true);
    const epoch = currentSessionEpoch();
    try {
      await verifyEmailCode(email, code.trim());
      verifiedEpoch.current = epoch;
      await readProfileThenFinish();
    } catch (err) {
      if (!mounted.current) return;
      if (err instanceof ApiError && err.code === 'CODE_INVALID') setError(err.message);
      else setFailure(message(err));
      setBusy(false);
    }
  }

  return (
    <Sheet
      labelledBy={titleId}
      onClose={onClose}
      locked={busy}
      className="max-h-[90dvh] overflow-y-auto"
    >
      <h2 id={titleId} className="text-title font-extrabold leading-tight">
        {title}
      </h2>
      {intro && <p className="mt-1.5 text-body text-muted">{intro}</p>}
      <p className="mt-1.5 wrap-anywhere text-body text-muted" aria-live="polite">
        {sent
          ? `We sent a 6-digit code to ${email}. It can take a minute to arrive.`
          : `We'll send a 6-digit code to ${email}.`}
      </p>
      {refreshFailed ? (
        <div className="mt-4">
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl bg-brand-50 px-4 py-3 text-sm font-medium text-brand-700"
          >
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>Your email is verified, but we couldn't refresh your profile.</span>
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
      ) : (
        <form onSubmit={handleSubmit} noValidate className="mt-4">
          <Input
            data-autofocus
            label="Code"
            name="code"
            autoComplete="one-time-code"
            inputMode="numeric"
            placeholder="123456"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              if (error) setError(validateCode(e.target.value));
            }}
            error={error}
            disabled={busy}
          />
          {failure && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-2xl bg-brand-50 px-4 py-3 text-sm font-medium text-brand-700"
            >
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span className="wrap-anywhere">{failure}</span>
            </div>
          )}
          <div className="mt-5 space-y-2 pb-2">
            <Button type="submit" size="lg" fullWidth loading={busy}>
              Verify
            </Button>
            <Button
              variant="ghost"
              fullWidth
              loading={sending}
              disabled={busy || secondsLeft > 0}
              onClick={() => void send()}
            >
              {secondsLeft > 0 ? `Send a new code in ${secondsLeft}s` : 'Send a new code'}
            </Button>
            <Button
              size="lg"
              fullWidth
              variant="secondary"
              aria-disabled={busy || undefined}
              onClick={busy ? undefined : onClose}
            >
              Verify later
            </Button>
          </div>
        </form>
      )}
    </Sheet>
  );
}
