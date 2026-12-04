import { useState } from 'react';
import { usePhotoUpload, type PhotoUploadStatus } from './usePhotoUpload';

const PHOTO_BUSY: PhotoUploadStatus[] = ['preparing', 'sending', 'processing'];

/**
 * The state behind a PhotoField: the upload (usePhotoUpload) plus whether the current photo was taken off.
 * `imageUploadId` is what a save sends: the new upload once processed, null after Remove, undefined to keep.
 */
export function usePhotoField(storeId: string, currentUrl: string | null) {
  const photo = usePhotoUpload(storeId);
  const [removed, setRemoved] = useState(false);
  // The photo a save settled on, kept on screen until the reloaded store catches up (or if the reload fails).
  const [saved, setSaved] = useState<{ url: string | null } | null>(null);
  if (saved && saved.url === currentUrl) setSaved(null);
  const uploading = PHOTO_BUSY.includes(photo.status);
  // A failed upload shows what stays (its error says why).
  const picking = uploading || photo.status === 'ready';
  return {
    photo,
    uploading,
    shown: picking ? photo.preview : removed ? null : saved ? saved.url : currentUrl,
    picking,
    removed,
    remove: () => {
      photo.cancel();
      setRemoved(Boolean(currentUrl));
    },
    imageUploadId: photo.uploadId ?? (removed ? null : undefined),
    dirty: picking || removed,
    /** After a save: show `savedUrl` until the store's own photo matches it. */
    reset: (savedUrl: string | null) => {
      photo.cancel();
      setRemoved(false);
      setSaved({ url: savedUrl });
    },
  };
}
