import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { IconButton } from '../../components/IconButton';
import { Input } from '../../components/Input';
import { Select } from '../../components/Select';
import { Switch } from '../../components/Switch';
import { cn } from '../../lib/cn';
import { errorText } from '../../lib/errorText';
import { useT } from '../../lib/i18n';
import { useLeaveWarning } from '../../lib/useLeaveWarning';
import { createOrderWindow, deleteOrderWindow, updateOrderWindow } from '../../services/preOrders';
import type { ManagedMenuItem, ModifierGroup, OrderWindow } from '../../types/api';
import { DaysBeforeSelect } from './DaysBeforeSelect';
import { DAYS } from './hoursRules';
import {
  PRE_ORDER_LIMITS,
  choiceMissing,
  draftFromWindow,
  draftProblem,
  draftToBody,
  emptyDraft,
  preOrderSentence,
  sameDraft,
  type PreOrderDraft,
} from './preOrderRules';
import { PreOrderRuns } from './PreOrderRuns';
import { TimeSelect } from './TimeSelect';

interface PreOrderFormProps {
  storeId: string;
  /** The pre-order being edited; null for a new one. */
  window: OrderWindow | null;
  menu: ManagedMenuItem[];
  /** Each item's modifier groups (the menu editor's data), for the fixed choice when options are off. */
  groupsOf: (menuItemId: string) => ModifierGroup[];
  /** After a save or a delete: the list reloads and the form closes. */
  onDone: () => void;
  /** After a run changed: the list reloads, the form stays. */
  onRunChanged: () => void;
  onCancel: () => void;
}

const step = 'mt-5 space-y-3';
const heading = 'text-body font-extrabold';

/** The one form of a pre-order, in six steps (P7-B.5): name, items, pickup, orders open and close, limit, customers may. */
export function PreOrderForm({
  storeId,
  window: saved,
  menu,
  groupsOf,
  onDone,
  onRunChanged,
  onCancel,
}: PreOrderFormProps) {
  const t = useT();
  const start = useMemo(() => (saved ? draftFromWindow(saved) : emptyDraft()), [saved]);
  const [draft, setDraft] = useState<PreOrderDraft>(start);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dirty = !sameDraft(draft, start);
  useLeaveWarning(dirty);

  const set = (patch: Partial<PreOrderDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const byId = useMemo(() => new Map(menu.map((i) => [i.id, i])), [menu]);
  const names = useMemo(() => Object.fromEntries(menu.map((i) => [i.id, i.name])), [menu]);
  const atLimit = draft.items.length >= PRE_ORDER_LIMITS.items;
  const chosen = new Set(draft.items.map((i) => i.menuItemId));
  const matches = menu
    .filter((i) => !i.archivedAt && !chosen.has(i.id))
    .filter((i) => i.name.toLowerCase().includes(search.trim().toLowerCase()));

  const problem = draftProblem(draft);
  const missing = choiceMissing(draft, groupsOf);
  const sentence = preOrderSentence(draft, names, t);

  const run = async (write: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await write();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    const body = draftToBody(draft);
    const ok = await run(() =>
      saved ? updateOrderWindow(storeId, saved.id, body) : createOrderWindow(storeId, body),
    );
    if (ok) onDone();
  };

  const setItem = (id: string, patch: Partial<PreOrderDraft['items'][number]>) =>
    set({ items: draft.items.map((i) => (i.menuItemId === id ? { ...i, ...patch } : i)) });
  const toggleDay = (day: number) =>
    set({
      weekdays: draft.weekdays.includes(day)
        ? draft.weekdays.filter((d) => d !== day)
        : [...draft.weekdays, day],
    });

  return (
    <div className="pt-4">
      <h2 className="text-lg font-extrabold">
        {saved ? t('Change pre-order') : t('New pre-order')}
      </h2>

      <section className={step} aria-labelledby="po-name">
        <h3 id="po-name" className={heading}>
          {t('1. Name')}
        </h3>
        <Input
          label={t('Name')}
          value={draft.name}
          maxLength={PRE_ORDER_LIMITS.nameMax}
          placeholder={t('Friday ramen night')}
          onChange={(e) => set({ name: e.target.value })}
        />
      </section>

      <section className={step} aria-labelledby="po-items">
        <h3 id="po-items" className={heading}>
          {t('2. Items')}
        </h3>
        {draft.items.map((i) => {
          const item = byId.get(i.menuItemId);
          const groups = groupsOf(i.menuItemId);
          return (
            <div key={i.menuItemId} className="rounded-xl border border-line bg-surface p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 flex-1 wrap-anywhere font-semibold">
                  {item?.name ?? t('An item no longer on the menu')}
                </p>
                <IconButton
                  label={t('Remove {name}', { name: item?.name ?? '' })}
                  icon={<X className="h-5 w-5" aria-hidden />}
                  onClick={() => set({ items: draft.items.filter((x) => x !== i) })}
                />
              </div>
              <Input
                className="mt-2"
                label={t('Most per pickup (optional)')}
                type="number"
                inputMode="numeric"
                min={1}
                max={PRE_ORDER_LIMITS.maxQty}
                value={i.maxQty}
                onChange={(e) => setItem(i.menuItemId, { maxQty: e.target.value })}
              />
              {!draft.allowModifiers &&
                groups.map((g) => {
                  const current = g.options.find((o) => i.fixedOptionIds.includes(o.id))?.id ?? '';
                  if (g.maxSelect > 1) {
                    const picked = g.options.filter((o) => i.fixedOptionIds.includes(o.id));
                    const full = picked.length >= g.maxSelect;
                    return (
                      <fieldset key={g.id} className="mt-2">
                        <legend className="mb-1 text-sm font-semibold">
                          {t('Choice for {item}, {group}', {
                            item: item?.name ?? '',
                            group: g.name,
                          })}
                        </legend>
                        {g.options.map((o) => {
                          const on = i.fixedOptionIds.includes(o.id);
                          return (
                            <label
                              key={o.id}
                              className="flex min-h-11 items-center gap-3 text-sm font-semibold"
                            >
                              <input
                                type="checkbox"
                                checked={on}
                                disabled={
                                  !on &&
                                  (full || i.fixedOptionIds.length >= PRE_ORDER_LIMITS.fixedChoices)
                                }
                                onChange={(e) =>
                                  setItem(i.menuItemId, {
                                    fixedOptionIds: e.target.checked
                                      ? [...i.fixedOptionIds, o.id]
                                      : i.fixedOptionIds.filter((x) => x !== o.id),
                                  })
                                }
                                className="h-5 w-5 accent-brand-600"
                              />
                              {o.name}
                            </label>
                          );
                        })}
                      </fieldset>
                    );
                  }
                  return (
                    <Select
                      key={g.id}
                      className="mt-2"
                      label={t('Choice for {item}, {group}', {
                        item: item?.name ?? '',
                        group: g.name,
                      })}
                      value={current}
                      placeholder={t('Choose one')}
                      options={[
                        ...(g.minSelect === 0 ? [{ value: '', label: t('No choice') }] : []),
                        ...g.options.map((o) => ({ value: o.id, label: o.name })),
                      ]}
                      onChange={(id) =>
                        setItem(i.menuItemId, {
                          fixedOptionIds: [
                            ...i.fixedOptionIds.filter((x) => !g.options.some((o) => o.id === x)),
                            ...(id ? [id] : []),
                          ],
                        })
                      }
                    />
                  );
                })}
            </div>
          );
        })}
        <Input
          label={t('Find an item on the menu')}
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          disabled={atLimit}
        />
        <ul className="max-h-60 divide-y divide-line/70 overflow-y-auto rounded-xl border border-line">
          {matches.map((i) => (
            <li key={i.id}>
              <button
                type="button"
                disabled={atLimit}
                className="flex min-h-11 w-full items-center gap-2 px-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus disabled:opacity-50"
                onClick={() =>
                  atLimit ||
                  set({
                    items: [...draft.items, { menuItemId: i.id, maxQty: '', fixedOptionIds: [] }],
                  })
                }
              >
                <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1 wrap-anywhere">{i.name}</span>
                <span className="text-caption font-semibold text-brand-700">{t('Add')}</span>
              </button>
            </li>
          ))}
          {matches.length === 0 && (
            <li className="px-3 py-3 text-caption text-muted">{t('No other item matches.')}</li>
          )}
        </ul>
      </section>

      <section className={step} aria-labelledby="po-pickup">
        <h3 id="po-pickup" className={heading}>
          {t('3. Pickup')}
        </h3>
        <div role="group" aria-label={t('How often')} className="flex gap-2">
          {[false, true].map((repeat) => (
            <button
              key={String(repeat)}
              type="button"
              aria-pressed={draft.repeat === repeat}
              className={cn(
                'min-h-11 flex-1 rounded-control border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                draft.repeat === repeat
                  ? 'border-brand-600 bg-brand-50 text-brand-700'
                  : 'border-line bg-surface text-muted',
              )}
              onClick={() => set({ repeat, opensNow: repeat ? false : draft.opensNow })}
            >
              {repeat ? t('Every week') : t('Once')}
            </button>
          ))}
        </div>
        {draft.repeat ? (
          <div role="group" aria-label={t('Days it repeats on')} className="flex flex-wrap gap-2">
            {DAYS.map(({ day, name }) => (
              <button
                key={day}
                type="button"
                aria-pressed={draft.weekdays.includes(day)}
                className={cn(
                  'min-h-11 min-w-11 rounded-control border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                  draft.weekdays.includes(day)
                    ? 'border-brand-600 bg-brand-50 text-brand-700'
                    : 'border-line bg-surface text-muted',
                )}
                onClick={() => toggleDay(day)}
              >
                {t(name)}
              </button>
            ))}
          </div>
        ) : (
          <Input
            label={t('Pickup date')}
            type="date"
            value={draft.onceOn}
            onChange={(e) => set({ onceOn: e.target.value })}
          />
        )}
        <div className="flex flex-wrap gap-3">
          <TimeSelect
            label={t('Pickup from')}
            value={draft.pickupFrom}
            onChange={(pickupFrom) => set({ pickupFrom })}
          />
          <TimeSelect
            label={t('Pickup until')}
            value={draft.pickupUntil}
            onChange={(pickupUntil) => set({ pickupUntil })}
          />
        </div>
      </section>

      <section className={step} aria-labelledby="po-open">
        <h3 id="po-open" className={heading}>
          {t('4. Orders open and close')}
        </h3>
        {!draft.repeat && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold">{t('Open for orders straight away')}</span>
            <Switch
              label={t('Open for orders straight away')}
              checked={draft.opensNow}
              onChange={(opensNow) => set({ opensNow })}
            />
          </div>
        )}
        {(draft.repeat || !draft.opensNow) && (
          <div className="flex flex-wrap gap-3">
            <DaysBeforeSelect
              label={t('Orders open')}
              value={draft.opensDaysBefore}
              onChange={(opensDaysBefore) => set({ opensDaysBefore })}
            />
            <TimeSelect
              label={t('Orders open at')}
              value={draft.opensAt}
              onChange={(opensAt) => set({ opensAt })}
            />
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <DaysBeforeSelect
            label={t('Orders close')}
            value={draft.cutoffDaysBefore}
            onChange={(cutoffDaysBefore) => set({ cutoffDaysBefore })}
          />
          <TimeSelect
            label={t('Orders close at')}
            value={draft.cutoffAt}
            onChange={(cutoffAt) => set({ cutoffAt })}
          />
        </div>
      </section>

      <section className={step} aria-labelledby="po-limit">
        <h3 id="po-limit" className={heading}>
          {t('5. Limit')}
        </h3>
        <Input
          label={t('Most orders per pickup (optional)')}
          type="number"
          inputMode="numeric"
          min={1}
          max={PRE_ORDER_LIMITS.maxOrders}
          value={draft.maxOrders}
          onChange={(e) => set({ maxOrders: e.target.value })}
        />
      </section>

      <section className={step} aria-labelledby="po-may">
        <h3 id="po-may" className={heading}>
          {t('6. Customers may')}
        </h3>
        <SwitchRow
          label={t('Choose item options')}
          checked={draft.allowModifiers}
          onChange={(allowModifiers) => set({ allowModifiers })}
        />
        <SwitchRow
          label={t('Add notes')}
          checked={draft.allowNotes}
          onChange={(allowNotes) => set({ allowNotes })}
        />
        {missing && (
          <p className="text-caption text-muted">
            {t('Options are off: choose what each item is made with, under Items.')}
          </p>
        )}
      </section>

      <div className="mt-5 rounded-xl bg-brand-50 p-3" aria-live="polite">
        <p className="text-caption font-semibold text-brand-700">{t('What customers will read')}</p>
        <p data-testid="preorder-sentence" className="mt-1 wrap-anywhere text-sm">
          {sentence || t('Pick an item and a day to see what customers will read.')}
        </p>
      </div>

      {saved && <PreOrderRuns storeId={storeId} window={saved} onChanged={onRunChanged} />}

      {dirty && problem && (
        <p className="mt-3 text-caption text-muted">{t(problem.key, problem.vars)}</p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-caption font-medium text-brand-700">
          {t(error)}
        </p>
      )}
      <Button
        fullWidth
        className="mt-3"
        loading={busy}
        disabled={!dirty || !!problem || missing}
        onClick={save}
      >
        {t('Save pre-order')}
      </Button>
      <Button fullWidth variant="secondary" className="mt-2" disabled={busy} onClick={onCancel}>
        {t('Close')}
      </Button>
      {saved && (
        <Button
          fullWidth
          variant="ghost-danger"
          className="mt-2"
          disabled={busy}
          onClick={() => setConfirmDelete(true)}
        >
          {t('Delete pre-order')}
        </Button>
      )}
      {saved && confirmDelete && (
        <ConfirmSheet
          title={t('Delete this pre-order?')}
          text={t(
            'Later runs with no orders are removed. A run that already has orders stays, so its customers can collect.',
          )}
          confirmLabel={t('Delete')}
          busy={busy}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={async () => {
            if (await run(() => deleteOrderWindow(storeId, saved.id))) onDone();
            else setConfirmDelete(false);
          }}
        />
      )}
    </div>
  );
}

function SwitchRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm font-semibold">{label}</span>
      <Switch label={label} checked={checked} onChange={onChange} />
    </div>
  );
}
