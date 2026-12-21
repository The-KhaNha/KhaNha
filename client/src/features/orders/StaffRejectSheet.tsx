import { useState } from 'react';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { Textarea } from '../../components/Input';
import { useT } from '../../lib/i18n';
import type { Order, RejectReason } from '../../types/api';
import {
  REJECT_NOTE_MAX,
  REJECT_REASONS,
  hasRefundablePayment,
  rejectBody,
  type RejectChoice,
} from './staffBoardRules';
import { pickupHeadline } from './pickupRules';

interface StaffRejectSheetProps {
  order: Order;
  /** "Reject this order?" or "Cancel this order?". */
  title: string;
  confirmLabel: string;
  /** Whether a stock reason may also mark the items sold out: a rejection does, a cancellation does not. */
  soldOutOption: boolean;
  busy: boolean;
  /** Whether the caller may mark items sold out; without it the option is not offered (the call would be a 403). */
  canEditStock?: boolean;
  onConfirm: (choice: RejectChoice) => void;
  onCancel: () => void;
}

/**
 * "Reject this order?" and "Cancel this order?": a reason (required) and an optional note; for a stock reason, whether to mark the items sold
 * out, which the board does after the rejection (it puts the order's units back, so marking first would be undone).
 */
export function StaffRejectSheet({
  order,
  title,
  confirmLabel,
  soldOutOption,
  busy,
  canEditStock = false,
  onConfirm,
  onCancel,
}: StaffRejectSheetProps) {
  const t = useT();
  const [reason, setReason] = useState<RejectReason | null>(null);
  const [note, setNote] = useState('');
  const [soldOut, setSoldOut] = useState(false);
  const body = rejectBody(reason, note);
  const fill = { token: pickupHeadline(order), name: order.customerName };

  return (
    <ConfirmSheet
      title={title}
      text={
        hasRefundablePayment(order)
          ? t('{token} for {name} will be refunded in full.', fill)
          : t('{token} for {name} was not paid online, so nothing will be refunded.', fill)
      }
      confirmLabel={confirmLabel}
      busy={busy}
      confirmDisabled={body === null}
      onCancel={onCancel}
      onConfirm={() =>
        body &&
        onConfirm({
          ...body,
          soldOut: soldOutOption && canEditStock && soldOut && reason === 'OUT_OF_STOCK',
        })
      }
    >
      <fieldset className="mt-4 space-y-1">
        <legend className="text-sm font-bold text-ink">{t('Why?')}</legend>
        {REJECT_REASONS.map((r) => (
          <label key={r.key} className="flex min-h-11 items-center gap-3 text-body">
            <input
              type="radio"
              name="reject-reason"
              className="h-5 w-5 accent-brand-500"
              checked={reason === r.key}
              onChange={() => setReason(r.key)}
            />
            {t(r.label)}
          </label>
        ))}
      </fieldset>
      {soldOutOption && canEditStock && reason === 'OUT_OF_STOCK' && (
        <label className="mt-2 flex min-h-11 items-center gap-3 text-body">
          <input
            type="checkbox"
            className="h-5 w-5 accent-brand-500"
            checked={soldOut}
            onChange={(e) => setSoldOut(e.target.checked)}
          />
          {t('Also mark these items sold out')}
        </label>
      )}
      <Textarea
        className="mt-3"
        label={t("Note for the café's records (optional)")}
        hint={`${note.trim().length}/${REJECT_NOTE_MAX}`}
        rows={2}
        value={note}
        error={
          note.trim().length > REJECT_NOTE_MAX
            ? t('At most {max} characters.', { max: REJECT_NOTE_MAX })
            : undefined
        }
        onChange={(e) => setNote(e.target.value)}
      />
    </ConfirmSheet>
  );
}
