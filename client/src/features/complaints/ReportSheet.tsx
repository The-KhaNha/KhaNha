import { useCallback, useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { Select } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { Textarea } from '../../components/Input';
import { errorText } from '../../lib/errorText';
import { useT } from '../../lib/i18n';
import { reportOrder, writeToOfficer, type ComplaintKind } from '../../services/complaints';
import type { Complaint } from '../../types/api';
import { ComplaintPhotoSend, PickPhotoButton } from './ComplaintPhotoSend';
import { BODY_MAX, KINDS, validateReport } from './complaintRules';

interface ReportSheetProps {
  /** The collected order it is about; null writes to the grievance officer about no single order. */
  order: { id: string; orderNumber: number } | null;
  /** The complaint exists (and again when its photo has gone up): reload whatever lists it. */
  onChanged: () => void;
  onClose: () => void;
}

/**
 * "Report a problem": what happened, the words, an optional photo. The complaint goes first and the photo after it, so
 * one that fails never loses what was typed: a refused complaint keeps the form as it was, and a failed photo leaves the
 * sent complaint on screen with Try again.
 */
export function ReportSheet({ order, onChanged, onClose }: ReportSheetProps) {
  const t = useT();
  const [kind, setKind] = useState<ComplaintKind>(order ? 'WRONG_ITEM' : 'OTHER');
  const [body, setBody] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<Complaint | null>(null);

  const problem = validateReport(body);
  // Stable: ComplaintPhotoSend reports once through it.
  const photoSent = useCallback(() => onChanged(), [onChanged]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (problem || busy) return;
    setBusy(true);
    setError(null);
    try {
      const input = { kind, body: body.trim() };
      const complaint = order ? await reportOrder(order.id, input) : await writeToOfficer(input);
      onChanged();
      if (photo) setSent(complaint);
      else onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      labelledBy="report-title"
      onClose={onClose}
      locked={busy}
      className="max-h-[90dvh] overflow-y-auto"
    >
      <h2 id="report-title" className="text-title font-extrabold leading-tight">
        {order ? t('Report a problem') : t('Contact the grievance officer')}
      </h2>
      {sent ? (
        <div className="mt-3 space-y-3">
          <p role="status" className="text-body text-muted">
            {t('We have your complaint. Your photo goes next.')}
          </p>
          <p className="wrap-anywhere whitespace-pre-line rounded-control bg-surface-2 px-4 py-3 text-body">
            <bdi>{sent.body}</bdi>
          </p>
          <ComplaintPhotoSend complaintId={sent.id} file={photo ?? undefined} onSent={photoSent} />
          <Button size="lg" fullWidth variant="secondary" data-autofocus onClick={onClose}>
            {t('Done')}
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="mt-3 space-y-4">
          <p className="text-body leading-relaxed text-muted">
            {order
              ? t(
                  "Tell the café's counter first: it is the quickest way to put it right. If that did not settle it, tell us here.",
                )
              : t(
                  'This goes to our grievance officer, not to a café. We acknowledge it within 48 hours.',
                )}
          </p>
          <div>
            <span className="block text-sm font-semibold">{t('What happened?')}</span>
            <Select
              label={t('What happened?')}
              className="mt-1.5"
              value={kind}
              onChange={(next) => setKind(next as ComplaintKind)}
              options={KINDS.map((k) => ({
                value: k.value,
                label: t(k.label),
              }))}
            />
          </div>
          <Textarea
            data-autofocus
            label={t('Tell us more')}
            rows={4}
            maxLength={BODY_MAX}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            error={touched && problem ? t(problem) : undefined}
          />
          {/* Only a complaint about an order can have a photo; the server refuses one on a letter to the officer. */}
          {order && (
            <div className="space-y-2">
              {photo && (
                <p className="wrap-anywhere text-caption text-muted">
                  <bdi>{photo.name}</bdi>
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <PickPhotoButton
                  label={photo ? t('Change photo') : t('Add a photo (optional)')}
                  onPick={setPhoto}
                  disabled={busy}
                />
                {photo && (
                  <Button
                    type="button"
                    variant="ghost-danger"
                    disabled={busy}
                    onClick={() => setPhoto(null)}
                  >
                    {t('Remove')}
                  </Button>
                )}
              </div>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm font-semibold text-brand-700">
              {t(error)}
            </p>
          )}
          <div className="space-y-2 pb-2">
            <Button type="submit" size="lg" fullWidth loading={busy}>
              {t('Send')}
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
      )}
    </Sheet>
  );
}
