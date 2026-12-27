import { useState } from 'react';
import { Coins, Pencil } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { IconButton } from '../../components/IconButton';
import { Input } from '../../components/Input';
import { Skeleton } from '../../components/Skeleton';
import { Switch } from '../../components/Switch';
import { errorText } from '../../lib/errorText';
import { formatDay, formatPaise } from '../../lib/format';
import { tr, useT } from '../../lib/i18n';
import { setCost } from '../../services/manageCosts';
import type { UnitCost } from '../../types/api';
import {
  COST_EARLIEST_DAY,
  COST_LIMITS,
  isCostDay,
  parsePaise,
  rupeesText,
  todayIn,
} from './costRules';
import { useCosts } from './useManage';

type Target = { menuItemId: string } | { optionId: string };

/** Each dish with its cost today and, under it, the add-ons it can be made with; one cost is edited at a time. */
export function CostList({ storeId }: { storeId: string }) {
  const t = useT();
  const { data, error, reload } = useCosts(storeId);
  const [onlyMissing, setOnlyMissing] = useState(false);
  // The row being edited: an add-on shared by two dishes has a row under each, so the dish is part of the key.
  // Each opening is its own object, so a save that lands late closes only the editor it started from, never a later
  // opening of the same row.
  const [editing, setEditing] = useState<{ key: string } | null>(null);

  if (!data)
    return error ? (
      <ErrorState
        compact
        className="mt-4"
        title={t('Unable to load the costs.')}
        message={t(error.message)}
        onRetry={reload}
        unreachable={error.isUnreachable}
      />
    ) : (
      <div className="mt-4 space-y-3" aria-busy aria-label={t('Loading the costs')}>
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    );

  // The last day a cost may start from is today where the café is; read at each use, so a form open across midnight
  // allows the new day. From the costs answer itself: a brand template cannot read its opening hours.
  const { timezone } = data;
  const today = () => todayIn(timezone);
  const groups = new Map(data.modifierGroups.map((g) => [g.id, g]));
  const missing = data.items.filter((i) => !i.cost).length;
  const items = onlyMissing ? data.items.filter((i) => !i.cost) : data.items;

  const row = (key: string, name: string, cost: UnitCost | null, target: Target) => (
    <CostRow
      name={name}
      cost={cost}
      editing={editing?.key === key}
      onEdit={() => setEditing({ key })}
      onClose={() => setEditing(null)}
      today={today}
      onSave={async (unitCostPaise, effectiveFrom) => {
        const started = editing;
        await setCost(storeId, { ...target, unitCostPaise, effectiveFrom });
        // Only the editor this save came from: one opened meanwhile, even this row's again, keeps its draft.
        setEditing((open) => (open === started ? null : open));
        reload();
      }}
    />
  );

  return (
    <section className="mt-4" aria-labelledby="costs-title">
      <h2 id="costs-title" className="text-title font-extrabold">
        {t('Item costs')}
      </h2>
      <p className="text-caption text-muted">
        {t('What one of each costs you to make. Customers never see this.')}
      </p>
      {error && (
        <ErrorState
          compact
          className="mt-3"
          title={t('Showing the saved costs')}
          message={t("We couldn't refresh them just now.")}
          retryLabel={t('Retry')}
          onRetry={reload}
          unreachable={error.isUnreachable}
        />
      )}
      {data.items.length === 0 ? (
        <EmptyState
          icon={Coins}
          tone="neutral"
          title={t('No items yet')}
          description={t('Add items on the Menu tab, then enter what they cost.')}
        />
      ) : (
        <>
          <div className="mt-2 flex min-h-11 items-center justify-between gap-3">
            <p className="text-sm font-semibold">
              {t('Only items with no cost ({n})', { n: missing })}
            </p>
            <Switch
              checked={onlyMissing}
              label={t('Only items with no cost ({n})', { n: missing })}
              onChange={setOnlyMissing}
            />
          </div>
          {items.length === 0 && (
            <p className="py-6 text-center text-body text-muted">{t('Every item has a cost.')}</p>
          )}
          <ul className="mt-2 space-y-3">
            {items.map((item) => (
              <li key={item.menuItemId}>
                <Card padding="md">
                  <p className="text-caption text-muted">{item.category}</p>
                  {row(item.menuItemId, item.name, item.cost, { menuItemId: item.menuItemId })}
                  {item.modifierGroupIds.map((groupId) => {
                    const group = groups.get(groupId);
                    return (
                      group && (
                        <div key={groupId} className="mt-2 border-l-2 border-line pl-3">
                          <p className="text-caption font-semibold text-muted">{group.name}</p>
                          <ul>
                            {group.options.map((option) => (
                              <li key={option.id}>
                                {row(`${item.menuItemId}:${option.id}`, option.name, option.cost, {
                                  optionId: option.id,
                                })}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )
                    );
                  })}
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function CostRow({
  name,
  cost,
  editing,
  onEdit,
  onClose,
  onSave,
  today,
}: {
  name: string;
  cost: UnitCost | null;
  editing: boolean;
  onEdit: () => void;
  onClose: () => void;
  /** Throws when the server refuses; the form then stays open with its reason. */
  onSave: (unitCostPaise: number, effectiveFrom: string) => Promise<void>;
  today: () => string;
}) {
  const t = useT();
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="wrap-anywhere font-semibold">{name}</p>
          <p className="text-caption text-muted">
            {cost
              ? t('{amount} since {day}', {
                  amount: formatPaise(cost.unitCostPaise),
                  day: formatDay(cost.effectiveFrom),
                })
              : t('No cost yet')}
            {cost?.source === 'TEMPLATE' && ` · ${t('Brand default')}`}
          </p>
        </div>
        {!editing && (
          <IconButton
            label={t('Edit the cost of {name}', { name })}
            icon={<Pencil className="h-4 w-4" aria-hidden />}
            onClick={onEdit}
          />
        )}
      </div>
      {editing && (
        <CostForm name={name} cost={cost} today={today} onClose={onClose} onSave={onSave} />
      )}
    </>
  );
}

function CostForm({
  name,
  cost,
  today,
  onClose,
  onSave,
}: {
  name: string;
  cost: UnitCost | null;
  today: () => string;
  onClose: () => void;
  onSave: (unitCostPaise: number, effectiveFrom: string) => Promise<void>;
}) {
  const t = useT();
  const [amount, setAmount] = useState(cost ? rupeesText(cost.unitCostPaise) : '');
  const [day, setDay] = useState(today);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<{ amount?: string; day?: string; form?: string }>({});

  async function save() {
    const paise = parsePaise(amount, COST_LIMITS.unitCostMaxPaise);
    if (paise === null)
      return setErrors({ amount: tr('Enter an amount in rupees, like 12 or 12.50.') });
    if (!isCostDay(day, today()))
      return setErrors({ day: tr('Choose a day from 2020 up to today.') });
    setSaving(true);
    setErrors({});
    try {
      await onSave(paise, day);
    } catch (err) {
      setErrors({ form: errorText(err) });
      setSaving(false);
    }
  }

  return (
    <form
      className="mt-2 space-y-3"
      aria-label={t('Cost of {name}', { name })}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Input
        label={t('Cost (₹)')}
        inputMode="decimal"
        autoFocus
        value={amount}
        disabled={saving}
        error={errors.amount && t(errors.amount)}
        onChange={(e) => setAmount(e.target.value)}
      />
      <Input
        label={t('From which day')}
        type="date"
        min={COST_EARLIEST_DAY}
        max={today()}
        value={day}
        disabled={saving}
        error={errors.day && t(errors.day)}
        onChange={(e) => setDay(e.target.value)}
      />
      {errors.form && (
        <p role="alert" className="text-caption font-medium text-brand-700">
          {t(errors.form)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={saving}>
          {t('Save')}
        </Button>
        <Button variant="ghost" disabled={saving} onClick={onClose}>
          {t('Cancel')}
        </Button>
      </div>
    </form>
  );
}
