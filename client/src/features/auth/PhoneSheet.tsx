import { CircleAlert } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { Sheet } from '../../components/Sheet';
import { ApiError } from '../../services/api';
import { updateMe } from '../../services/auth';
import { currentSessionEpoch, useAuthStore } from './authStore';
import { validatePhone } from './validation';

/** Adds or changes the account's phone number. Mount it only while it is open. */
export function PhoneSheet({ phone, onClose }: { phone: string | null; onClose: () => void }) {
  const setPhone = useAuthStore((s) => s.setPhone);
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const titleId = useId();
  const [value, setValue] = useState(phone ?? '');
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

  return (
    <Sheet
      labelledBy={titleId}
      onClose={onClose}
      locked={busy}
      className="max-h-[90dvh] overflow-y-auto"
    >
      <h2 id={titleId} className="text-title font-extrabold leading-tight">
        {phone ? 'Change phone number' : 'Add a phone number'}
      </h2>
      <form onSubmit={handleSubmit} noValidate className="mt-4">
        <Input
          data-autofocus
          label="Phone"
          type="tel"
          name="phone"
          autoComplete="tel"
          inputMode="tel"
          placeholder="98765 43210"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(validatePhone(e.target.value));
          }}
          error={error}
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
            Save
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
