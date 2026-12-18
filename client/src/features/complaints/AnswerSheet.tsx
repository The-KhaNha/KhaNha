import { useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { Select } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { Textarea } from '../../components/Input';
import { errorText } from '../../lib/errorText';
import { optionalText } from '../auth/validation';
import { useT } from '../../lib/i18n';
import type { Decision } from '../../services/complaints';
import { DECISIONS, NOTE_MAX, validateNote } from './complaintRules';

/**
 * Answering a complaint: put it right, decline it (the customer reads why), or, for a café, ask an admin for a refund
 * (the note is then for the admin alone). The sheet closes when the answer is in; a refusal stays on it with the
 * reason and the typed note.
 */
export function AnswerSheet({
  refund,
  onAnswer,
  onClose,
}: {
  /** A café may hand a complaint to an admin for a refund; an admin may not. */
  refund: boolean;
  onAnswer: (decision: Decision, note: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const t = useT();
  const [decision, setDecision] = useState<Decision>('PUT_RIGHT');
  const [note, setNote] = useState('');
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const problem = validateNote(decision, note);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (problem || busy) return;
    setBusy(true);
    setError(null);
    try {
      // Trimmed as the API trims, so the saved answer can be compared with what was sent.
      await onAnswer(decision, optionalText(note));
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Sheet
      labelledBy="answer-title"
      onClose={onClose}
      locked={busy}
      className="max-h-[90dvh] overflow-y-auto"
    >
      <h2 id="answer-title" className="text-title font-extrabold leading-tight">
        {t('Answer this complaint')}
      </h2>
      <form onSubmit={submit} noValidate className="mt-3 space-y-4">
        <div>
          <span className="block text-sm font-semibold">{t('Your answer')}</span>
          <Select
            label={t('Your answer')}
            className="mt-1.5"
            value={decision}
            onChange={(next) => setDecision(next as Decision)}
            options={DECISIONS.filter((d) => refund || d.value !== 'REFUND_ASKED').map((d) => ({
              value: d.value,
              label: t(d.label),
            }))}
          />
        </div>
        <Textarea
          data-autofocus
          label={decision === 'REFUND_ASKED' ? t('Note for the admin') : t('Note for the customer')}
          hint={
            decision === 'REFUND_ASKED'
              ? t('Only the admin reads this. The customer does not.')
              : decision === 'DECLINED'
                ? t('Required: the customer reads why.')
                : t('Optional. The customer reads it.')
          }
          hintPlacement="below"
          rows={4}
          maxLength={NOTE_MAX}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          error={touched && problem ? t(problem) : undefined}
        />
        {error && (
          <p role="alert" className="text-sm font-semibold text-brand-700">
            {t(error)}
          </p>
        )}
        <div className="space-y-2 pb-2">
          <Button type="submit" size="lg" fullWidth loading={busy}>
            {t('Send answer')}
          </Button>
          <Button
            type="button"
            size="lg"
            fullWidth
            variant="secondary"
            disabled={busy}
            onClick={onClose}
          >
            {t('Cancel')}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
