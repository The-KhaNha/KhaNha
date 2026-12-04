import { Button } from './Button';
import { useT } from '../lib/i18n';
import { Sheet } from './Sheet';

interface ConfirmSheetProps {
  title: string;
  text: string;
  confirmLabel: string;
  onConfirm: () => void;
  /** Also Escape and the backdrop. */
  onCancel: () => void;
  busy?: boolean;
}

/** "Are you sure?" for a destructive tap: the ReplaceCartSheet pattern. Mount it only while the question is open. */
export function ConfirmSheet({
  title,
  text,
  confirmLabel,
  onConfirm,
  onCancel,
  busy,
}: ConfirmSheetProps) {
  const t = useT();
  // While the action is out, Keep would only look like it stopped it: the server carries it out regardless.
  const cancel = busy ? undefined : onCancel;

  return (
    <Sheet labelledBy="confirm-title" describedBy="confirm-text" onClose={onCancel} locked={busy}>
      <h2 id="confirm-title" className="text-title font-extrabold leading-tight">
        {title}
      </h2>
      <p id="confirm-text" className="mt-2 wrap-anywhere text-body leading-relaxed text-muted">
        {text}
      </p>
      <div className="mt-5 space-y-2 pb-2">
        <Button
          size="lg"
          fullWidth
          data-autofocus
          variant="secondary"
          aria-disabled={busy || undefined}
          onClick={cancel}
        >
          {t('Keep')}
        </Button>
        <Button size="lg" fullWidth variant="danger" loading={busy} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Sheet>
  );
}
