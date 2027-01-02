import { X } from 'lucide-react';
import { Button } from '../../components/Button';
import { IconButton } from '../../components/IconButton';
import { tr, useT } from '../../lib/i18n';
import { PickPhotoButton } from '../complaints/ComplaintPhotoSend';
import type { PhotoUploadStatus, usePhotoUpload } from '../manage/usePhotoUpload';

const STEPS: Partial<Record<PhotoUploadStatus, string>> = {
  preparing: tr('Preparing the photo…'),
  sending: tr('Sending the photo…'),
  processing: tr('Making it ready…'),
  ready: tr('Photo ready: add a caption if you like, then Send.'),
};

/**
 * The reply box's photo (P16 PR 07): a button that opens the camera or gallery, then the chosen photo's preview while
 * it uploads, its step, a retry when it fails, and a way to take it off. The reply sends it once it is ready.
 */
export function ChatPhotoPicker({
  photo,
  disabled,
}: {
  photo: ReturnType<typeof usePhotoUpload>;
  disabled: boolean;
}) {
  const t = useT();
  if (photo.status === 'idle')
    return (
      <PickPhotoButton
        label={t('Add a photo')}
        disabled={disabled}
        onPick={(file) => void photo.upload(file)}
      />
    );
  const step = STEPS[photo.status];
  return (
    <div className="flex items-start gap-3">
      {photo.preview && (
        <img
          src={photo.preview}
          alt={t('The photo to send')}
          className="h-16 w-16 shrink-0 rounded-control bg-surface-2 object-cover"
        />
      )}
      <div className="min-w-0 flex-1 space-y-1">
        {step && (
          <p role="status" className="text-caption text-muted">
            {t(step)}
          </p>
        )}
        {photo.error && (
          <p role="alert" className="text-caption font-semibold text-brand-700">
            {t(photo.error)}
          </p>
        )}
        {photo.status === 'failed' && (
          <Button type="button" variant="tint" onClick={photo.retry}>
            {t('Try again')}
          </Button>
        )}
      </div>
      <IconButton
        label={t('Remove the photo')}
        icon={<X className="h-5 w-5" />}
        onClick={photo.cancel}
        disabled={disabled}
      />
    </div>
  );
}
