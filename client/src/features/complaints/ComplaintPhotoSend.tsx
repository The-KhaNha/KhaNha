import { useEffect, useRef } from 'react';
import { ImagePlus } from 'lucide-react';
import { Button } from '../../components/Button';
import { tr, useT } from '../../lib/i18n';
import { usePhotoUpload, type PhotoUploadStatus } from '../manage/usePhotoUpload';

const STEPS: Partial<Record<PhotoUploadStatus, string>> = {
  preparing: tr('Preparing the photo…'),
  sending: tr('Sending the photo…'),
  processing: tr('Making it ready…'),
  ready: tr('Photo sent.'),
};

/** A button that opens the phone's photo chooser; the chosen file goes to `onPick`. */
export function PickPhotoButton({
  label,
  onPick,
  disabled,
}: {
  label: string;
  onPick: (file: File) => void;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          e.target.value = '';
          if (chosen) onPick(chosen);
        }}
      />
      <Button
        type="button"
        variant="secondary"
        wrap
        disabled={disabled}
        iconLeft={<ImagePlus className="h-4 w-4" aria-hidden />}
        onClick={() => input.current?.click()}
      >
        {label}
      </Button>
    </>
  );
}

/**
 * Sends a complaint's photo after the complaint itself exists, so a photo that fails never loses the words. It starts
 * with `file` when given, shows each step, and keeps a failure on screen with Try again and a different photo.
 * `onSent` runs once the server has the photo.
 */
export function ComplaintPhotoSend({
  complaintId,
  file,
  onSent,
}: {
  complaintId: string;
  file?: File;
  onSent: () => void;
}) {
  const t = useT();
  const photo = usePhotoUpload('', complaintId);
  const started = useRef(false);
  const reported = useRef(false);
  const { upload } = photo;
  useEffect(() => {
    if (file && !started.current) {
      started.current = true;
      void upload(file);
    }
    // The hook aborts on cleanup (StrictMode replay), so let the next run start again.
    return () => {
      started.current = false;
    };
  }, [file, upload]);
  useEffect(() => {
    if (photo.status === 'ready' && !reported.current) {
      reported.current = true;
      onSent();
    }
  }, [photo.status, onSent]);

  const busy = ['preparing', 'sending', 'processing'].includes(photo.status);
  const step = photo.status === 'failed' ? undefined : STEPS[photo.status];
  return (
    <div className="space-y-2">
      <p aria-live="polite" className="text-caption text-muted">
        {step ? t(step) : null}
      </p>
      {photo.error && (
        <p role="alert" className="text-caption font-medium text-brand-700">
          {t(photo.error)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {photo.status === 'failed' && (
          <Button type="button" variant="tint" onClick={photo.retry}>
            {t('Try again')}
          </Button>
        )}
        {!busy && photo.status !== 'ready' && (
          <PickPhotoButton
            label={photo.status === 'idle' && !file ? t('Add a photo') : t('Choose another photo')}
            onPick={(chosen) => void upload(chosen)}
          />
        )}
      </div>
    </div>
  );
}
