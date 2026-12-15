import { useId, useState, type FormEvent } from 'react';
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
  const titleId = useId();
  const [value, setValue] = useState(phone ?? '');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const invalid = validatePhone(value);
    setError(invalid);
    if (invalid) return;
    setBusy(true);
    const epoch = currentSessionEpoch();
    try {
      const { user } = await updateMe({ phone: value.trim() });
      setPhone(user.phone, epoch);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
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
