import { LocateFixed } from 'lucide-react';
import { lazy, Suspense, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { chipClasses } from '../components/chipClasses';
import { Input, Textarea } from '../components/Input';
import { PhotoField } from '../features/manage/PhotoField';
import { usePhotoField } from '../features/manage/usePhotoField';
import { VALIDATION } from '../features/config/fallbacks';
import { useConfig } from '../features/config/useConfig';
import {
  fieldErrorsOf,
  locationProblem,
  profileChanges,
  reconcileDraft,
  TAGS_MAX,
  tagsOf,
  toggleTag,
  toProfileDraft,
  type ProfileDraft,
} from '../features/manage/storeProfileRules';
import { DeleteFlow } from '../features/manage/DeleteFlow';
import { archiveStore, updateStoreProfile } from '../services/manageStores';
import type { ManagedStore } from '../types/api';
import { tr, useT } from '../lib/i18n';
import { useLeaveWarning } from '../lib/useLeaveWarning';
import { useGeolocation } from '../lib/useGeolocation';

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
    const problem = locationProblem(draft);
    if (problem) {
      setErrors((e) => ({ ...e, location: problem }));
      return;
    }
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

  /** A change to the tags or the location, which are not one text box each. */
  const patch = (next: Partial<ProfileDraft>, errorKey: 'tags' | 'location') => {
    setDraft((d) => ({ ...d, ...next }));
    setErrors(({ [errorKey]: _gone, ...rest }) => rest);
    setFormError(null);
    setSaved(false);
  };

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
            <CuisineField
              value={draft.tags}
              disabled={saving}
              error={errors.tags}
              onChange={(tags) => patch({ tags }, 'tags')}
            />
            <LocationField
              lat={draft.lat}
              lng={draft.lng}
              disabled={saving}
              error={errors.location}
              onChange={(next) => patch(next, 'location')}
            />
          </>
        )}
        {formError && (
          <p role="alert" className="text-sm font-semibold text-brand-700">
            {t(formError)}
          </p>
        )}
        {(store.whatsappChatUrl ?? store.whatsappNumber) && (
          <WhatsAppLink
            url={store.whatsappChatUrl ?? `https://wa.me/${store.whatsappNumber ?? ''}`}
          />
        )}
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

/** Up to three cuisine tags from the config's list, as chips (P12.1). The labels are the server's. */
function CuisineField({
  value,
  disabled,
  error,
  onChange,
}: {
  value: string;
  disabled: boolean;
  error?: string;
  onChange: (tags: string) => void;
}) {
  const t = useT();
  const { tags } = useConfig().discovery;
  const known = tags.map((tag) => tag.id);
  const chosen = tagsOf(value).filter((id) => known.includes(id));
  return (
    // min-w-0: a fieldset keeps min-content width, which at 200% text runs past a 360px screen.
    <fieldset className="min-w-0">
      <legend className="text-sm font-semibold">{t('Cuisine')}</legend>
      <p className="mt-0.5 text-xs text-muted">{t('Choose up to {count}.', { count: TAGS_MAX })}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {tags.map((tag) => {
          const on = chosen.includes(tag.id);
          return (
            <button
              key={tag.id}
              type="button"
              aria-pressed={on}
              disabled={disabled || (!on && chosen.length >= TAGS_MAX)}
              onClick={() => onChange(toggleTag(value, tag.id, known))}
              className={chipClasses(on)}
            >
              {tag.label}
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-1.5 text-caption font-medium text-brand-700">
          {t(error)}
        </p>
      )}
    </fieldset>
  );
}

/** Where the café is (P12.2): from the device while standing in it, or typed. No map: nothing loads from elsewhere. */
function LocationField({
  lat,
  lng,
  disabled,
  error,
  onChange,
}: {
  lat: string;
  lng: string;
  disabled: boolean;
  error?: string;
  onChange: (next: { lat?: string; lng?: string }) => void;
}) {
  const t = useT();
  const { state, ask } = useGeolocation();
  const useHere = useRef<HTMLButtonElement>(null);
  const errorId = useId();
  // Counts the person's own changes: a position asked for before the latest one arrives too late.
  const edits = useRef(0);
  const edit = (next: { lat?: string; lng?: string }) => {
    edits.current += 1;
    onChange(next);
  };
  const failed =
    state.status === 'denied'
      ? tr('Location is blocked for this site. Allow it in your browser, or type the numbers.')
      : state.status === 'unavailable' || state.status === 'timed_out'
        ? tr('We couldn’t find where you are. Try again, or type the numbers.')
        : null;
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="text-sm font-semibold">{t('Location')}</legend>
      <p className="mt-0.5 text-xs text-muted">
        {t('Customers who choose ‘Near you’ see how far you are.')}
      </p>
      <Button
        ref={useHere}
        variant="secondary"
        wrap
        loading={state.status === 'asking'}
        disabled={disabled}
        iconLeft={<LocateFixed className="h-4 w-4" aria-hidden />}
        // Five decimals, about 1 m: what the server keeps.
        onClick={() => {
          const asked = edits.current;
          ask((p) => {
            if (asked !== edits.current) return;
            onChange({ lat: String(+p.lat.toFixed(5)), lng: String(+p.lng.toFixed(5)) });
          });
        }}
      >
        {t('Use this device’s location')}
      </Button>
      {failed && (
        <p role="status" className="text-caption font-medium text-brand-700">
          {t(failed)}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Input
          label={t('Latitude')}
          inputMode="decimal"
          autoComplete="off"
          value={lat}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => edit({ lat: e.target.value })}
          className="min-w-0 flex-1 basis-32"
        />
        <Input
          label={t('Longitude')}
          inputMode="decimal"
          autoComplete="off"
          value={lng}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => edit({ lng: e.target.value })}
          className="min-w-0 flex-1 basis-32"
        />
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-caption font-medium text-brand-700">
          {t(error)}
        </p>
      )}
      {(lat || lng) && (
        <Button
          variant="secondary"
          disabled={disabled}
          onClick={() => {
            edit({ lat: '', lng: '' });
            // This button goes with the numbers: keep the keyboard on the field.
            useHere.current?.focus();
          }}
        >
          {t('Remove location')}
        </Button>
      )}
    </fieldset>
  );
}

/**
 * The café's WhatsApp chat link and a QR code to print for the counter (P7-B.3b). On the shared KhaNha number (P16) the
 * link names the café, so a scan starts on it.
 */
function WhatsAppLink({ url }: { url: string }) {
  const t = useT();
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
