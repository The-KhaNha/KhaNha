import { useState } from 'react';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { Textarea } from '../../components/Input';
import { errorText } from '../../lib/errorText';
import { useT } from '../../lib/i18n';
import { optionalText } from '../auth/validation';
import { REASON_MAX, validateReason } from './manageReviewRules';

/**
 * A decision on a review that needs a reason (report, publish, hide). It closes once the server took it; a refusal stays
 * on it with the typed reason. The caller's texts arrive already translated.
 */
export function ReasonSheet({
  title,
  text,
  confirmLabel,
  tone,
  onSubmit,
  onClose,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  tone: 'danger' | 'primary';
  onSubmit: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const problem = validateReason(reason);

  async function submit() {
    setTouched(true);
    if (problem || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(optionalText(reason));
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <ConfirmSheet
      title={title}
      text={text}
      confirmLabel={confirmLabel}
      cancelLabel={t('Cancel')}
      tone={tone}
      busy={busy}
      onConfirm={() => void submit()}
      onCancel={onClose}
    >
      <Textarea
        className="mt-3"
        label={t('Reason')}
        rows={3}
        maxLength={REASON_MAX}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        error={touched && problem ? t(problem) : undefined}
      />
      {error && (
        <p role="alert" className="mt-2 text-sm font-semibold text-brand-700">
          {t(error)}
        </p>
      )}
    </ConfirmSheet>
  );
}
