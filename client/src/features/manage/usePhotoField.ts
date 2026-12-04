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
  const uploading = PHOTO_BUSY.includes(photo.status);
  // A failed upload shows what stays (its error says why).
  const picking = uploading || photo.status === 'ready';
  return {
    photo,
    uploading,
    shown: picking ? photo.preview : removed ? null : currentUrl,
    picking,
    removed,
    remove: () => {
      photo.cancel();
      setRemoved(Boolean(currentUrl));
    },
    imageUploadId: photo.uploadId ?? (removed ? null : undefined),
    dirty: picking || removed,
    /** After a save: the store's own photo is the truth again. */
    reset: () => {
      photo.cancel();
      setRemoved(false);
    },
  };
}
