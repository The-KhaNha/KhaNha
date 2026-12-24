import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { Button } from '../../components/Button';
import { VALIDATION } from '../config/fallbacks';
import { IconButton } from '../../components/IconButton';
import { Input, Textarea } from '../../components/Input';
import { cn } from '../../lib/cn';
import { errorText } from '../../lib/errorText';
import { tr, useLangAttr, useT } from '../../lib/i18n';
import { useFocusTrap } from '../../lib/useFocusTrap';
import { useBackToClose } from '../../lib/useBackToClose';
import { ApiError } from '../../services/api';
import type { MenuItemInput } from '../../services/manageMenu';
import type { Diet, ManagedMenuItem, ModifierGroup } from '../../types/api';
import { PhotoField } from './PhotoField';
import { usePhotoField } from './usePhotoField';
import { useLeaveWarning } from '../../lib/useLeaveWarning';

interface ItemEditorProps {
  /** The store the item belongs to: its photo is uploaded there. */
  storeId: string;
  /** The item to edit; null adds a new one. */
  item: ManagedMenuItem | null;
  /** The store's categories, offered while typing; a new name is allowed. */
  categories: string[];
  /** Throws an ApiError on refusal; resolving closes the editor. `groupIds`: the item's choices, in order. */
  onSave: (input: MenuItemInput, groupIds: string[]) => Promise<void>;
  onClose: () => void;
  /** The store's choices (P3.2) the item may offer; none hides the field. */
  modifierGroups?: ModifierGroup[];
  /** The ones the item offers now. */
  groupIds?: string[];
}

const { nameMax, descriptionMax, categoryMax, prepOffsetMax } = VALIDATION.menuItem;

const DIETS: { value: Diet | null; label: string }[] = [
  { value: null, label: tr('Not marked') },
  { value: 'VEG', label: tr('Veg') },
  { value: 'EGG', label: tr('Egg') },
  { value: 'NON_VEG', label: tr('Non-veg') },
];

/** Whole rupees only, as the API wants; null for anything else so the form says so before the round-trip. */
const parsePrice = (text: string): number | null =>
  /^\d+$/.test(text.trim()) ? Number(text) : null;

/** The extra minutes: a whole number 0-prepOffsetMax, or null so the form says so before the round-trip. */
const parseOffset = (text: string): number | null =>
  /^\d+$/.test(text.trim()) && Number(text) <= prepOffsetMax ? Number(text) : null;

/**
 * The item form: a bottom sheet on phones, a side panel from `md` (the ItemDetailSheet pattern). Field errors come
 * from the API's `details.field`; any other refusal shows under the buttons. A new photo goes up as soon as it is
 * chosen (usePhotoUpload); saving attaches it once it is processed.
 */
export function ItemEditor({
  storeId,
  item,
  categories,
  onSave,
  onClose,
  modifierGroups = [],
  groupIds = [],
}: ItemEditorProps) {
  const t = useT();
  const lang = useLangAttr();
  const dialogRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  useFocusTrap(dialogRef, true);
  useBackToClose(true, onClose);
  const [form, setForm] = useState({
    name: item?.name ?? '',
    description: item?.description ?? '',
    price: item ? String(item.price) : '',
    category: item?.category ?? '',
    diet: item?.diet ?? null,
    isPopular: item?.isPopular ?? false,
    prepOffset: String(item?.prepOffsetMinutes ?? 0),
  });
  const [busy, setBusy] = useState(false);
  const [chosenGroups, setChosenGroups] = useState<string[]>(groupIds);
  // The item's choices may arrive after the editor opened (a slow connection): take them then, unless the manager
  // has already ticked something, so a save never sends the empty list it started with.
  const groupKey = groupIds.join();
  const [syncedKey, setSyncedKey] = useState(groupKey);
  const [groupsTouched, setGroupsTouched] = useState(false);
  if (groupKey !== syncedKey) {
    setSyncedKey(groupKey);
    if (!groupsTouched) setChosenGroups(groupIds);
  }
  const field = usePhotoField(storeId, item?.imageUrl ?? null);
  // What was there when the editor opened: anything else is an edit a reload would lose.
  const [opened] = useState(form);
  useLeaveWarning(
    groupsTouched ||
      field.dirty ||
      (Object.keys(form) as (keyof typeof form)[]).some((key) => form[key] !== opened[key]),
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  // A save can outlive the editor (Escape while pending); only a mounted instance may close or set state.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setFieldErrors(({ [key]: _gone, ...rest }) => rest);
    setFormError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const price = parsePrice(form.price);
    if (price === null) return setFieldErrors({ price: tr('Enter the price in whole rupees.') });
    const prepOffsetMinutes = parseOffset(form.prepOffset);
    if (prepOffsetMinutes === null)
      return setFieldErrors({
        prepOffset: tr('Enter a whole number from 0 to {max}.'),
      });
    setBusy(true);
    setFieldErrors({});
    setFormError(null);
    try {
      // In the store's order, so the item offers them as the choices list shows them.
      const orderedGroups = modifierGroups
        .map((g) => g.id)
        .filter((id) => chosenGroups.includes(id));
      await onSave(
        {
          name: form.name.trim(),
          description: form.description.trim(),
          price,
          category: form.category.trim() || null,
          diet: form.diet,
          isPopular: form.isPopular,
          prepOffsetMinutes,
          ...(field.imageUploadId === undefined ? {} : { imageUploadId: field.imageUploadId }),
        },
        orderedGroups,
      );
      if (mounted.current) onClose();
    } catch (err) {
      if (!mounted.current) return;
      const field = err instanceof ApiError ? err.details?.field : undefined;
      if (err instanceof ApiError && field) setFieldErrors({ [field]: err.message });
      else setFormError(errorText(err));
      setBusy(false);
    }
  };

  return createPortal(
    <div lang={lang} className="fixed inset-0 z-50 flex items-end justify-center md:justify-end">
      {/* Pointer-only: Escape and the close button are the keyboard ways out. */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 animate-fade-in bg-overlay/45"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={item ? t('Edit item') : t('Add item')}
        tabIndex={-1}
        className="relative max-h-[92dvh] w-full animate-sheet-up overflow-y-auto rounded-t-card bg-surface p-5 pb-safe shadow-float outline-none md:max-h-none md:h-full md:max-w-[420px] md:rounded-none"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-title font-extrabold">{item ? t('Edit item') : t('Add item')}</h2>
          <IconButton label={t('Close')} icon={<X className="h-5 w-5" />} onClick={onClose} />
        </div>
        <form onSubmit={submit} className="mt-3 space-y-3" noValidate>
          <PhotoField field={field} srcSet={item?.imageSrcSet} disabled={busy} />
          <Input
            label={t('Name')}
            value={form.name}
            maxLength={nameMax}
            error={fieldErrors.name && t(fieldErrors.name)}
            onChange={(e) => set('name', e.target.value)}
            data-autofocus
          />
          <Textarea
            label={t('Description')}
            hint={t('Optional')}
            value={form.description}
            maxLength={descriptionMax}
            error={fieldErrors.description && t(fieldErrors.description)}
            onChange={(e) => set('description', e.target.value)}
          />
          <Input
            label={t('Price (₹)')}
            inputMode="numeric"
            value={form.price}
            error={fieldErrors.price && t(fieldErrors.price)}
            onChange={(e) => set('price', e.target.value)}
          />
          <Input
            label={t('Category')}
            hint={t('Pick one, type a new one, or leave it blank for Others')}
            list={listId}
            value={form.category}
            maxLength={categoryMax}
            error={fieldErrors.category && t(fieldErrors.category)}
            onChange={(e) => set('category', e.target.value)}
          />
          <Input
            label={t('Takes longer by (min)')}
            hint={t('Added to the wait for orders with this item')}
            hintPlacement="below"
            inputMode="numeric"
            value={form.prepOffset}
            error={fieldErrors.prepOffset && t(fieldErrors.prepOffset, { max: prepOffsetMax })}
            onChange={(e) => set('prepOffset', e.target.value)}
          />
          <datalist id={listId}>
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <fieldset>
            <legend className="mb-1.5 text-sm font-semibold text-ink">{t('Diet')}</legend>
            <div className="flex flex-wrap gap-2">
              {DIETS.map(({ value, label }) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={form.diet === value}
                  onClick={() => set('diet', value)}
                  className={cn(
                    'min-h-11 rounded-control border px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                    form.diet === value
                      ? 'border-brand-600 bg-brand-50 text-brand-700'
                      : 'border-line bg-surface text-muted',
                  )}
                >
                  {t(label)}
                </button>
              ))}
            </div>
          </fieldset>
          {modifierGroups.length > 0 && (
            <fieldset>
              <legend className="mb-1.5 text-sm font-semibold text-ink">{t('Choices')}</legend>
              {modifierGroups.map((g) => (
                <label
                  key={g.id}
                  className="flex min-h-11 items-center gap-3 text-sm font-semibold"
                >
                  <input
                    type="checkbox"
                    checked={chosenGroups.includes(g.id)}
                    onChange={(e) => {
                      setGroupsTouched(true);
                      setChosenGroups((ids) =>
                        e.target.checked ? [...ids, g.id] : ids.filter((id) => id !== g.id),
                      );
                    }}
                    className="h-5 w-5 accent-brand-600"
                  />
                  {g.name}
                </label>
              ))}
            </fieldset>
          )}
          <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
            <input
              type="checkbox"
              checked={form.isPopular}
              onChange={(e) => set('isPopular', e.target.checked)}
              className="h-5 w-5 accent-brand-600"
            />
            {t('Show as popular')}
          </label>
          {formError && (
            <p role="alert" className="text-caption font-medium text-brand-700">
              {t(formError)}
            </p>
          )}
          <Button type="submit" size="lg" fullWidth loading={busy} disabled={field.uploading}>
            {item ? t('Save changes') : t('Add item')}
          </Button>
        </form>
      </div>
    </div>,
    document.body,
  );
}
