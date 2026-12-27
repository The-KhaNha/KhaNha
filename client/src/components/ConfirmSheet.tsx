import { useState, type ReactNode } from 'react';
import { Button } from './Button';
import { Input, Textarea } from './Input';
import { useT } from '../lib/i18n';
import { Sheet } from './Sheet';

interface ConfirmSheetProps {
  title: string;
  text: string;
  confirmLabel: string;
  /** Receives the reason, trimmed, when `reasonMax` asks for one. */
  onConfirm: (reason?: string) => void;
  /** Also Escape and the backdrop. */
  onCancel: () => void;
  busy?: boolean;
  /** Extra content between the text and the buttons (a reason picker); the sheet owns the buttons. */
  children?: ReactNode;
  /** Disables the confirm button (a picker with nothing chosen yet). */
  confirmDisabled?: boolean;
  /** `primary` for a step that is not destructive (going live, moving a batch): the confirm button in the brand colour. */
  tone?: 'danger' | 'primary';
  /** What cancelling means here, when "Keep" does not say it ("Not yet"). */
  cancelLabel?: string;
  /**
   * The typed confirmation (an admin suspending a store, P7.4; an owner deleting a branch): confirming waits until this
   * word (the store's slug, the branch's name) is typed, in any case and with blanks around it as the server accepts it,
   * so a weighty step on the wrong row cannot be one stray tap.
   */
  confirmWord?: string;
  /** Asks why, in at most this many characters: confirming waits for one, and `onConfirm` receives it trimmed. */
  reasonMax?: number;
}

/** "Are you sure?" for a destructive or weighty tap: the ReplaceCartSheet pattern. Mount it only while the question is open. */
export function ConfirmSheet({
  title,
  text,
  confirmLabel,
  onConfirm,
  onCancel,
  busy,
  children,
  confirmDisabled,
  tone = 'danger',
  cancelLabel,
  confirmWord,
  reasonMax,
}: ConfirmSheetProps) {
  const t = useT();
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const trimmed = reason.trim();
  const waiting =
    (confirmWord !== undefined &&
      typed.trim().toLowerCase() !== confirmWord.trim().toLowerCase()) ||
    (reasonMax !== undefined && (trimmed.length === 0 || trimmed.length > reasonMax));
  // While the action is out, Keep would only look like it stopped it: the server carries it out regardless.
  const cancel = busy ? undefined : onCancel;

  return (
    <Sheet
      labelledBy="confirm-title"
      describedBy="confirm-text"
      onClose={onCancel}
      locked={busy}
      className="max-h-[90dvh] overflow-y-auto overscroll-contain"
    >
      <h2 id="confirm-title" className="text-title font-extrabold leading-tight">
        {title}
      </h2>
      <p id="confirm-text" className="mt-2 wrap-anywhere text-body leading-relaxed text-muted">
        {text}
      </p>
      {children}
      {reasonMax !== undefined && (
        <Textarea
          className="mt-4"
          label={t('Reason')}
          hint={`${trimmed.length}/${reasonMax}`}
          rows={3}
          maxLength={reasonMax}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          disabled={busy}
        />
      )}
      {confirmWord !== undefined && (
        <Input
          className="mt-4"
          label={t('Type {word} to confirm', { word: confirmWord })}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          disabled={busy}
        />
      )}
      <div className="mt-5 space-y-2 pb-2">
        <Button
          size="lg"
          fullWidth
          data-autofocus
          variant="secondary"
          aria-disabled={busy || undefined}
          onClick={cancel}
        >
          {cancelLabel ?? t('Keep')}
        </Button>
        <Button
          data-testid="journey-confirm"
          size="lg"
          fullWidth
          variant={tone}
          loading={busy}
          disabled={confirmDisabled || waiting}
          onClick={() => onConfirm(reasonMax === undefined ? undefined : trimmed)}
        >
          {confirmLabel}
        </Button>
      </div>
    </Sheet>
  );
}
