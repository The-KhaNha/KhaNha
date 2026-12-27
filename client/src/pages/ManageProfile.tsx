import { lazy, Suspense, useState, type FormEvent } from 'react';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { Input, Textarea } from '../components/Input';
import { PhotoField } from '../features/manage/PhotoField';
import { usePhotoField } from '../features/manage/usePhotoField';
import { VALIDATION } from '../features/config/fallbacks';
import {
  fieldErrorsOf,
  profileChanges,
  reconcileDraft,
  toProfileDraft,
  type ProfileDraft,
} from '../features/manage/storeProfileRules';
import { DeleteFlow } from '../features/manage/DeleteFlow';
import { archiveStore, updateStoreProfile } from '../services/manageStores';
import type { ManagedStore } from '../types/api';
import { useT } from '../lib/i18n';
import { useLeaveWarning } from '../lib/useLeaveWarning';

const { nameMax, taglineMax, descriptionMax, areaMax, addressMax } = VALIDATION.store;
// The encoder is the QR code's only dependency: loaded only for a store with a live WhatsApp number.
const QrCode = lazy(() => import('../components/QrCode'));

/**
 * `/manage/:storeSlug/profile`: the name, tagline, description, place and phone customers see. Managers and the owner;
 * on the template, what new branches copy.
 */
export function ManageProfileTab({ store, onSaved }: { store: ManagedStore; onSaved: () => void }) {
  const t = useT();
  // `before` is the store as last loaded or saved: what the draft is compared with (CodeRabbit #88).
  const [before, setBefore] = useState(() => toProfileDraft(store));
  const [draft, setDraft] = useState(before);
  const [synced, setSynced] = useState(store);
  if (store !== synced) {
    // A refresh (someone else's save): untouched fields follow it; edited ones stay the person's.
    const next = toProfileDraft(store);
    setDraft(reconcileDraft(draft, before, next));
    setBefore(next);
    setSynced(store);
  }
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const photo = usePhotoField(store.id, store.imageUrl);
  const changes = {
    ...profileChanges(before, draft),
    ...(photo.imageUploadId === undefined ? {} : { imageUploadId: photo.imageUploadId }),
  };
  const dirty = Object.keys(changes).length > 0;
  // A photo still uploading is not a change yet, but leaving loses it all the same.
  useLeaveWarning(dirty || photo.dirty);

  const set = (key: keyof ProfileDraft) => (e: { target: { value: string } }) => {
    setDraft((d) => ({ ...d, [key]: e.target.value }));
    setErrors(({ [key]: _gone, ...rest }) => rest);
    setFormError(null);
    setSaved(false);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!dirty || saving || photo.uploading) return;
    setSaving(true);
    try {
      const updated = await updateStoreProfile(store.id, changes);
      const saved = toProfileDraft(updated);
      setBefore(saved);
      setDraft(saved);
      photo.reset(updated.imageUrl);
      setSaved(true);
      onSaved();
    } catch (err) {
      const { fields, form } = fieldErrorsOf(err);
      setErrors(fields);
      setFormError(form);
    } finally {
      setSaving(false);
    }
  }

  const field = (key: keyof ProfileDraft, label: string, max?: number, hint?: string) => (
    <Input
      label={label}
      hint={hint}
      value={draft[key]}
      maxLength={max}
      disabled={saving}
      error={errors[key] && t(errors[key])}
      onChange={set(key)}
    />
  );

  return (
    <Card as="section" padding="lg" className="mt-4">
      <form onSubmit={submit} noValidate className="space-y-4" aria-label={t('Store profile')}>
        <PhotoField field={photo} variant="cover" disabled={saving} />
        {field('name', t('Name'), nameMax)}
        {field('tagline', t('Tagline'), taglineMax, t('Optional'))}
        <Textarea
          label={t('Description')}
          hint={t('Optional')}
          value={draft.description}
          maxLength={descriptionMax}
          disabled={saving}
          error={errors.description && t(errors.description)}
          onChange={set('description')}
        />
        {!store.isTemplate && (
          <>
            {field('area', t('Area'), areaMax, t('Optional'))}
            {field(
              'addressLine',
              t('Address'),
              addressMax,
              store.status === 'ACTIVE' ? undefined : t('Needed to publish'),
            )}
            {field('contactPhone', t('Phone'), undefined, t('Optional'))}
            {field(
              'supportWhatsappNumber',
              t('Café WhatsApp number'),
              undefined,
              t(
                'Optional. A number someone at the café answers; the WhatsApp bot offers it to customers.',
              ),
            )}
          </>
        )}
        {formError && (
          <p role="alert" className="text-sm font-semibold text-brand-700">
            {t(formError)}
          </p>
        )}
        {store.whatsappNumber && <WhatsAppLink number={store.whatsappNumber} />}
        <div className="flex items-center justify-between gap-3 border-t border-line/70 pt-4">
          <p role="status" className="text-caption font-semibold text-success-700">
            {saved && !photo.dirty ? t('Saved') : ''}
          </p>
          <Button type="submit" loading={saving} disabled={!dirty || photo.uploading}>
            {t('Save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** The café's live WhatsApp number as a link and a QR code to print for the counter (P7-B.3b). */
function WhatsAppLink({ number }: { number: string }) {
  const t = useT();
  const url = `https://wa.me/${number}`;
  return (
    <div className="space-y-2 border-t border-line/70 pt-4">
      <p className="font-semibold">{t('Your café on WhatsApp')}</p>
      <p className="text-caption text-muted">
        {t(
          'Customers who scan this or tap the link reach your café’s WhatsApp bot. Print it for the counter.',
        )}
      </p>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline break-all"
      >
        {url.replace(/^https:\/\//, '')}
      </a>
      <Suspense fallback={<div className="h-40 w-40" aria-hidden />}>
        <QrCode value={url} label={t('QR code for your café’s WhatsApp')} className="w-40" />
      </Suspense>
    </div>
  );
}

/**
 * Manage → Profile's danger zone, for the brand's owner on a branch: "Delete this branch" (an archive; order and payment
 * records are kept), confirmed with the branch's name and a code (DeleteFlow).
 */
export function DeleteBranchZone({
  store,
  email,
  onDeleted,
}: {
  store: ManagedStore;
  email: string;
  onDeleted: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <Card as="section" padding="lg" className="mt-4" aria-labelledby="delete-branch-title">
      <h2 id="delete-branch-title" className="font-bold">
        {t('Delete this branch')}
      </h2>
      <p className="mt-1 text-caption text-muted">
        {t(
          'It closes for good: customers can no longer find it and its team loses access. Order and payment records are kept. Finish every open order first.',
        )}
      </p>
      <Button variant="danger" className="mt-3" onClick={() => setOpen(true)}>
        {t('Delete branch')}
      </Button>
      {open && (
        <DeleteFlow
          kind="branch"
          name={store.name}
          email={email}
          archive={(body) => archiveStore(store.id, body)}
          onDone={onDeleted}
          onCancel={() => setOpen(false)}
        />
      )}
    </Card>
  );
}
