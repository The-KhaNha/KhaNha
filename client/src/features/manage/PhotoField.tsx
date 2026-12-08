import { useRef } from 'react';
import { ImagePlus } from 'lucide-react';
import { Button } from '../../components/Button';
import { FoodPhoto } from '../../components/FoodPhoto';
import { cn } from '../../lib/cn';
import type { PhotoUploadStatus } from './usePhotoUpload';
import type { usePhotoField } from './usePhotoField';

const PHOTO_STEPS: Partial<Record<PhotoUploadStatus, string>> = {
  preparing: 'Preparing the photo…',
  sending: 'Sending the photo…',
  processing: 'Making it ready…',
  ready: 'New photo ready. Save to use it.',
};

interface PhotoFieldProps {
  field: ReturnType<typeof usePhotoField>;
  /** The current photo's sizes; ignored while a new one is shown. */
  srcSet?: string | null;
  /** `thumb`: a 96px square beside the buttons (menu items). `cover`: a wide 16:9 box above them (a store). */
  variant?: 'thumb' | 'cover';
  /** Whatever else is saving: the buttons wait. */
  disabled?: boolean;
}

/**
 * Add / Change / Remove a store photo with upload progress, an error and Try again. It starts uploading as soon as a
 * file is chosen; the form's own Save attaches it (`field.imageUploadId`).
 */
export function PhotoField({
  field,
  srcSet,
  variant = 'thumb',
  disabled = false,
}: PhotoFieldProps) {
  const { photo, uploading, shown, picking } = field;
  const fileInput = useRef<HTMLInputElement>(null);
  const cover = variant === 'cover';
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-semibold text-ink">Photo</legend>
      <div className={cn('gap-3', cover ? 'space-y-3' : 'flex items-start')}>
        <FoodPhoto
          src={shown}
          srcSet={picking ? null : srcSet}
          alt=""
          className={cn(
            cover ? 'aspect-video w-full rounded-card' : 'h-24 w-24 shrink-0 rounded-control',
          )}
          sizes={cover ? '(min-width: 768px) 420px, 100vw' : '96px'}
        />
        <div className="min-w-0 flex-1 space-y-2">
          <p aria-live="polite" className="text-caption text-muted">
            {photo.status === 'failed' ? null : PHOTO_STEPS[photo.status]}
          </p>
          {photo.error && (
            <p role="alert" className="text-caption font-medium text-brand-700">
              {photo.error}
            </p>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              e.target.value = '';
              if (chosen) void photo.upload(chosen);
            }}
          />
          <div className="flex flex-wrap gap-2">
            {uploading ? (
              <Button type="button" variant="secondary" disabled={disabled} onClick={photo.cancel}>
                Cancel upload
              </Button>
            ) : (
              <Button
                type="button"
                variant="secondary"
                wrap
                disabled={disabled}
                onClick={() => fileInput.current?.click()}
              >
                <ImagePlus className="h-4 w-4" aria-hidden />
                {shown ? 'Change photo' : 'Add photo'}
              </Button>
            )}
            {photo.status === 'failed' && (
              <Button type="button" variant="tint" disabled={disabled} onClick={photo.retry}>
                Try again
              </Button>
            )}
            {!uploading && shown && (
              <Button
                type="button"
                variant="ghost-danger"
                disabled={disabled}
                onClick={field.remove}
              >
                Remove
              </Button>
            )}
          </div>
        </div>
      </div>
    </fieldset>
  );
}
