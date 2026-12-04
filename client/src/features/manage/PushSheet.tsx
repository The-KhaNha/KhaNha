import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../../components/Button';
import { ErrorState } from '../../components/ErrorState';
import { Skeleton } from '../../components/Skeleton';
import { useLangAttr, useT } from '../../lib/i18n';
import { useFocusTrap } from '../../lib/useFocusTrap';
import { useBackToClose } from '../../lib/useBackToClose';
import { useResource } from '../../lib/useResource';
import { ApiError } from '../../services/api';
import { fetchManagedMenu } from '../../services/manageMenu';
import { pushTemplate, type PushField } from '../../services/manageStores';
import type { ManagedMenuItem, ManagedStore } from '../../types/api';
import { PUSH_FIELDS, pushPreview } from './pushRules';

interface PushSheetProps {
  brandId: string;
  /** The template item to push. */
  item: ManagedMenuItem;
  /** The brand's branches (null while they load); only DRAFT and ACTIVE ones can receive a push. */
  branches: ManagedStore[] | null;
  branchesError?: ApiError | null;
  onRetryBranches?: () => void;
  onClose: () => void;
}

const Check = ({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) => (
  <label className="flex min-h-11 items-center gap-3 text-sm">
    <input
      type="checkbox"
      className="h-5 w-5 accent-brand-600"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
    {label}
  </label>
);

const toggle = <T,>(list: T[], value: T, on: boolean) =>
  on ? [...list, value] : list.filter((v) => v !== value);

/**
 * "Push to branches": choose branches and fields, see what each branch's copy (found by lineage) will change, confirm.
 * Stock, availability, order and popularity never move. A sheet on phones, a dialog from `md`.
 */
export function PushSheet({
  brandId,
  item,
  branches,
  branchesError,
  onRetryBranches,
  onClose,
}: PushSheetProps) {
  const t = useT();
  const lang = useLangAttr();
  const targets = (branches ?? []).filter((b) => b.status === 'DRAFT' || b.status === 'ACTIVE');
  // null until the person changes the choice: every branch is chosen, including ones that arrive after the sheet opens.
  const [picked, setPicked] = useState<string[] | null>(null);
  const storeIds = picked ?? targets.map((b) => b.id);
  const setStoreIds = (update: (ids: string[]) => string[]) => setPicked(update(storeIds));
  const [fields, setFields] = useState<PushField[]>(['price']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);
  useBackToClose(true, onClose);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Every branch's own list, to find its copy: not persisted, read fresh each time the sheet opens. Each on its own: one
  // branch that fails to load blocks only a push that includes it.
  const menus = useResource(
    async () => {
      const settled = await Promise.allSettled(targets.map((b) => fetchManagedMenu(b.id)));
      return targets.map((b, i) => {
        const result = settled[i]!;
        return [b.id, result.status === 'fulfilled' ? result.value : null] as const;
      });
    },
    {
      key: `manage:push:${item.id}:${targets.map((b) => b.id).join(',')}`,
      enabled: branches !== null,
    },
  );
  const lists = new Map((menus.data ?? []).map(([id, list]) => [id, list] as const));
  const unloaded = targets.filter((b) => storeIds.includes(b.id) && menus.data && !lists.get(b.id));
  const copyIn = (id: string) =>
    lists.get(id)?.find((i) => i.templateItemId === item.id && i.archivedAt === null);
  const sameNameIn = (id: string) =>
    !!lists
      .get(id)
      ?.some(
        (i) =>
          i.archivedAt === null && i.name.trim().toLowerCase() === item.name.trim().toLowerCase(),
      );
  const preview = targets
    .filter((b) => storeIds.includes(b.id))
    .flatMap((b) => pushPreview(item, b.name, copyIn(b.id), fields, sameNameIn(b.id), t));

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      setDone(await pushTemplate(brandId, { itemIds: [item.id], storeIds, fields }));
      menus.reload();
    } catch (err) {
      setError(
        err instanceof ApiError ? t(err.message) : t('Something went wrong. Please try again.'),
      );
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div
      lang={lang}
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-6"
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 animate-fade-in bg-overlay/45"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="push-title"
        tabIndex={-1}
        className="relative max-h-[90dvh] w-full animate-sheet-up overflow-y-auto rounded-t-card bg-surface p-5 pb-safe shadow-float outline-none md:max-w-[480px] md:animate-scale-in md:rounded-card"
      >
        <h2 id="push-title" className="text-title font-extrabold leading-tight">
          {t('Push “{item}” to branches', { item: item.name })}
        </h2>
        {branches === null ? (
          branchesError ? (
            <ErrorState
              compact
              className="mt-3"
              title={t("Couldn't load the branches")}
              message={branchesError.message}
              onRetry={onRetryBranches}
              unreachable={branchesError.isUnreachable}
            />
          ) : (
            <div className="mt-4" aria-busy aria-label={t('Loading the branches')}>
              <Skeleton className="h-24" />
            </div>
          )
        ) : targets.length === 0 ? (
          <p className="mt-3 text-body text-muted">
            {t('This brand has no branch to push to yet.')}
          </p>
        ) : (
          <>
            <fieldset className="mt-4">
              <legend className="text-caption font-semibold text-muted">{t('Branches')}</legend>
              {targets.map((b) => (
                <Check
                  key={b.id}
                  label={b.status === 'DRAFT' ? t('{name} (draft)', { name: b.name }) : b.name}
                  checked={storeIds.includes(b.id)}
                  onChange={(on) => setStoreIds((ids) => toggle(ids, b.id, on))}
                />
              ))}
            </fieldset>
            <fieldset className="mt-3">
              <legend className="text-caption font-semibold text-muted">
                {t('What to overwrite')}
              </legend>
              {PUSH_FIELDS.map(({ key, label }) => (
                <Check
                  key={key}
                  label={t(label)}
                  checked={fields.includes(key)}
                  onChange={(on) => setFields((f) => toggle(f, key, on))}
                />
              ))}
            </fieldset>
            <section
              aria-label={t('What will change')}
              className="mt-3 rounded-control bg-surface-2 p-3 text-sm"
            >
              {menus.isLoading ? (
                <Skeleton className="h-10" />
              ) : !menus.data || unloaded.length > 0 ? (
                <ErrorState
                  compact
                  title={
                    unloaded.length > 0
                      ? t("Couldn't load {names}: untick it or retry", {
                          names: unloaded.map((b) => b.name).join(', '),
                        })
                      : t("Couldn't load the branches' menus")
                  }
                  message={menus.error?.message}
                  onRetry={menus.reload}
                  unreachable={menus.error?.isUnreachable}
                />
              ) : preview.length === 0 ? (
                <p className="text-muted">
                  {t('Nothing to change: the chosen branches already match.')}
                </p>
              ) : (
                <ul className="space-y-1">
                  {preview.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
            </section>
            <p className="mt-2 text-caption text-muted">
              {t("Stock, on/off and the order of each branch's menu stay as they are.")}
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm font-semibold text-brand-700">
            {error}
          </p>
        )}
        {done !== null && (
          <p role="status" className="mt-3 text-sm font-semibold text-success-700">
            {done === 1 ? t('1 branch updated.') : t('{n} branches updated.', { n: done })}
          </p>
        )}
        <div className="mt-4 space-y-2 pb-2">
          <Button
            size="lg"
            fullWidth
            loading={busy}
            disabled={
              storeIds.length === 0 ||
              fields.length === 0 ||
              !menus.data ||
              unloaded.length > 0 ||
              preview.length === 0
            }
            onClick={() => void confirm()}
          >
            {t('Push')}
          </Button>
          <Button size="lg" fullWidth variant="secondary" onClick={onClose}>
            {done !== null ? t('Done') : t('Cancel')}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
