import { useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Input, Textarea } from '../../components/Input';
import { Select } from '../../components/Select';
import { errorText } from '../../lib/errorText';
import { useT } from '../../lib/i18n';
import { ApiError } from '../../services/api';
import type { AnnouncementInput } from '../../services/announcements';
import type { Announcement } from '../../types/api';
import {
  SLIDE_KINDS,
  SLIDE_LIMITS,
  toSlideDraft,
  toSlideInput,
  validateSlide,
  type SlideDraft,
} from './bannerRules';
import { PhotoField } from './PhotoField';
import { usePhotoField } from './usePhotoField';

interface BannerSlideFormProps {
  /** The store whose slide this is; null: a platform notice (no photo, no item). */
  storeId: string | null;
  /** The slide to change; null posts a new one. */
  saved: Announcement | null;
  /** The store's items a slide may open. */
  items?: { id: string; name: string }[];
  /** Throws an ApiError on refusal; resolving closes the form. */
  onSave: (input: AnnouncementInput) => Promise<void>;
  onDelete?: () => Promise<void>;
  onCancel: () => void;
}

/**
 * One posted slide: its kind, title, text, photo, item and when it shows (native date-and-time inputs, the device's
 * clock). Field errors come from the rules first, then the API's `details.field`; anything else shows under the buttons.
 */
export function BannerSlideForm({
  storeId,
  saved,
  items = [],
  onSave,
  onDelete,
  onCancel,
}: BannerSlideFormProps) {
  const t = useT();
  const platform = storeId === null;
  const [draft, setDraft] = useState<SlideDraft>(() =>
    toSlideDraft(saved, undefined, platform ? undefined : items.map((item) => item.id)),
  );
  // English keys and server sentences, translated where drawn.
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const photo = usePhotoField(storeId ?? '', saved?.imageUrl ?? null);
  const set = (patch: Partial<SlideDraft>) => setDraft((d) => ({ ...d, ...patch }));

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      const field = err instanceof ApiError ? err.details?.field : undefined;
      const message = errorText(err);
      setErrors(field ? { [field]: message } : { form: message });
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const found = validateSlide(draft);
    setErrors(found);
    if (Object.keys(found).length > 0 || busy) return;
    void run(() =>
      onSave({
        ...toSlideInput(draft, platform),
        ...(platform || photo.imageUploadId === undefined
          ? {}
          : { imageUploadId: photo.imageUploadId }),
      }),
    );
  }

  return (
    <Card as="section" padding="lg">
      <form onSubmit={submit} noValidate className="space-y-4">
        <h2 className="text-lg font-extrabold">{saved ? t('Change slide') : t('New slide')}</h2>
        <Select
          label={t('Kind')}
          value={draft.kind}
          options={SLIDE_KINDS.map((k) => ({ value: k.value, label: t(k.label) }))}
          onChange={(kind) => set({ kind: kind as SlideDraft['kind'] })}
        />
        <Input
          label={t('Title')}
          hint={`${draft.title.trim().length}/${SLIDE_LIMITS.titleMax}`}
          value={draft.title}
          maxLength={SLIDE_LIMITS.titleMax}
          error={errors.title && t(errors.title, { max: SLIDE_LIMITS.titleMax })}
          onChange={(e) => set({ title: e.target.value })}
        />
        <Textarea
          label={t('Text')}
          hint={`${draft.body.trim().length}/${SLIDE_LIMITS.bodyMax}`}
          value={draft.body}
          maxLength={SLIDE_LIMITS.bodyMax}
          rows={2}
          error={errors.body && t(errors.body, { max: SLIDE_LIMITS.bodyMax })}
          onChange={(e) => set({ body: e.target.value })}
        />
        {!platform && <PhotoField field={photo} disabled={busy} />}
        {!platform && (
          <Select
            label={t('Opens the item')}
            value={draft.menuItemId}
            options={[
              { value: '', label: t('No item') },
              ...items.map((item) => ({ value: item.id, label: item.name })),
            ]}
            onChange={(menuItemId) => set({ menuItemId })}
          />
        )}
        {errors.menuItemId && (
          <p role="alert" className="text-caption font-medium text-brand-700">
            {t(errors.menuItemId)}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            type="datetime-local"
            label={t('Starts')}
            value={draft.startsAt}
            error={errors.startsAt && t(errors.startsAt)}
            onChange={(e) => set({ startsAt: e.target.value })}
          />
          <Input
            type="datetime-local"
            label={t('Ends')}
            hint={t('Optional')}
            value={draft.endsAt}
            error={errors.endsAt && t(errors.endsAt)}
            onChange={(e) => set({ endsAt: e.target.value })}
          />
        </div>
        {errors.form && (
          <p role="alert" className="text-sm font-semibold text-brand-700">
            {t(errors.form)}
          </p>
        )}
        <div className="flex flex-wrap gap-2 border-t border-line/70 pt-4">
          <Button type="submit" loading={busy} disabled={photo.uploading}>
            {saved ? t('Save') : t('Post')}
          </Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
            {t('Cancel')}
          </Button>
          {onDelete && (
            <Button
              type="button"
              variant="ghost-danger"
              disabled={busy}
              className="ml-auto"
              onClick={() => void run(onDelete)}
            >
              {t('Delete')}
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}
