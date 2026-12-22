import { CircleAlert } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { Sheet } from '../../components/Sheet';
import { ApiError } from '../../services/api';
import {
  confirmPhoneChange,
  requestPhoneChange,
  resendPhoneCode,
  updateMe,
} from '../../services/auth';
import { currentSessionEpoch, useAuthStore } from './authStore';
import { PhoneField } from './PhoneField';
import { normalizePhone } from './phoneRules';
import { validatePhone } from './validation';
import { VerifyCodeSheet } from './VerifyCodeSheet';

interface PhoneSheetProps {
  phone: string | null;
  onClose: () => void;
  /** The number was proved and the stored profile says so (checkout places its order again, with this number). */
  onVerified?: (phone: string) => void;
  title?: string;
}

/**
 * Adds, changes or proves the account's phone number (P15 part 07): a customer's number is proved by a 6-digit code
 * on WhatsApp (Supabase Auth's phone change) before it becomes theirs; an admin, who never verifies a phone, saves it
 * as before. Mount it only while it is open.
 */
export function PhoneSheet({ phone, onClose, onVerified, title }: PhoneSheetProps) {
  const setPhone = useAuthStore((s) => s.setPhone);
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const isAdmin = useAuthStore((s) => s.user?.role === 'ADMIN');
  const titleId = useId();
  const [value, setValue] = useState(phone ?? '');
  // The number a code was sent to: the sheet moves on to the code.
  const [asked, setAsked] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Android Back closes the sheet mid-save. A save that lands later must not close a newer sheet, and its answer may
  // be older than a save made since, so it is not written to the store: the profile is read again instead.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true; // StrictMode runs the cleanup, then the effect again.
    return () => {
      mounted.current = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const invalid = validatePhone(value);
    setError(invalid);
    setFailure(undefined);
    if (invalid) return;
    setBusy(true);
    const epoch = currentSessionEpoch();
    try {
      if (!isAdmin) {
        // What the picker shows (a restored 9876543210 is +919876543210), for the code, the resend and the proof.
        const phone = normalizePhone(value);
        await requestPhoneChange(phone);
        if (mounted.current) setAsked(phone);
        return;
      }
      const { user } = await updateMe({ phone: value.trim() });
      if (mounted.current) {
        setPhone(user.phone, epoch);
        onClose();
      } else void refreshProfile(epoch);
    } catch (err) {
      // Only a server error about the phone belongs on the field; a timeout is not a bad number.
      const message = err instanceof ApiError ? err.message : 'Something went wrong.';
      if (err instanceof ApiError && err.details?.field === 'phone') setError(message);
      else setFailure(message);
      setBusy(false);
    }
  }

  if (asked)
    return (
      <VerifyCodeSheet
        destination={asked}
        via="WhatsApp"
        sendOnOpen={false}
        send={() => resendPhoneCode(asked)}
        verify={(code) => confirmPhoneChange(asked, code)}
        title="Verify your number"
        onVerified={onVerified ? () => onVerified(asked) : onClose}
        onClose={onClose}
      />
    );

  return (
    <Sheet
      labelledBy={titleId}
      onClose={onClose}
      locked={busy}
      className="max-h-[90dvh] overflow-y-auto"
    >
      <h2 id={titleId} className="text-title font-extrabold leading-tight">
        {title ?? (phone ? 'Change phone number' : 'Add a phone number')}
      </h2>
      <form onSubmit={handleSubmit} noValidate className="mt-4">
        <PhoneField
          data-autofocus
          label="Phone"
          name="phone"
          value={value}
          onChange={(next) => {
            setValue(next);
            if (error) setError(validatePhone(next));
          }}
          error={error}
          hint={isAdmin ? undefined : "We'll send a code on WhatsApp"}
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
            {isAdmin ? 'Save' : 'Send code'}
          </Button>
          <Button
            size="lg"
            fullWidth
            variant="secondary"
            aria-disabled={busy || undefined}
            onClick={busy ? undefined : onClose}
          >
            Cancel
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
