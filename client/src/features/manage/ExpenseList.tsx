import { useState } from 'react';
import { Plus, ReceiptText, Trash2 } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { IconButton } from '../../components/IconButton';
import { Input } from '../../components/Input';
import { Select } from '../../components/Select';
import { Skeleton } from '../../components/Skeleton';
import { errorText } from '../../lib/errorText';
import { formatDay, formatPaise } from '../../lib/format';
import { tr, useT } from '../../lib/i18n';
import { randomUuid } from '../../lib/uuid';
import { addExpense, deleteExpense, type ExpenseInput } from '../../services/manageCosts';
import type { Expense } from '../../types/api';
import {
  CATEGORY_LABELS,
  COST_EARLIEST_DAY,
  COST_LIMITS,
  RECURRENCE_LABELS,
  isCostDay,
  parsePaise,
} from './costRules';
import { useExpenses } from './useManage';

/** The café's expenses, newest first, with add and delete. */
export function ExpenseList({ storeId, today }: { storeId: string; today: () => string }) {
  const t = useT();
  const { data, error, reload } = useExpenses(storeId);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Expense | null>(null);
  const [busy, setBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  async function remove(expense: Expense) {
    setBusy(true);
    setRemoveError(null);
    try {
      await deleteExpense(storeId, expense.id);
    } catch (err) {
      setRemoveError(errorText(err));
    }
    setBusy(false);
    setRemoving(null);
    reload();
  }

  return (
    <section className="mt-6" aria-labelledby="expenses-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="expenses-title" className="text-title font-extrabold">
          {t('Expenses')}
        </h2>
        {!adding && (
          <Button variant="secondary" wrap onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" aria-hidden />
            {t('Add expense')}
          </Button>
        )}
      </div>
      {adding && (
        <ExpenseForm
          today={today}
          onClose={() => setAdding(false)}
          onSave={async (input) => {
            try {
              await addExpense(storeId, input);
              setAdding(false);
            } finally {
              // Also after a failure: an answer lost on the way may still have recorded it.
              reload();
            }
          }}
        />
      )}
      {removeError && (
        <p role="alert" className="mt-2 text-caption font-medium text-brand-700">
          {t(removeError)}
        </p>
      )}
      {error && (
        <ErrorState
          compact
          className="mt-3"
          title={data ? t('Showing the saved expenses') : t('Unable to load the expenses.')}
          message={t(error.message)}
          retryLabel={t('Retry')}
          onRetry={reload}
          unreachable={error.isUnreachable}
        />
      )}
      {!data ? (
        !error && (
          <div className="mt-3" aria-busy aria-label={t('Loading the expenses')}>
            <Skeleton className="h-20" />
          </div>
        )
      ) : data.length === 0 ? (
        <EmptyState
          icon={ReceiptText}
          tone="neutral"
          className="py-8"
          title={t('No expenses yet')}
          description={t(
            'Add rent, salaries and other spending to see what the café really earns.',
          )}
        />
      ) : (
        <ul className="mt-3 space-y-2">
          {data.map((e) => (
            <li key={e.id}>
              <Card padding="md">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {t(CATEGORY_LABELS[e.category])} · {formatPaise(e.amountPaise)}
                    </p>
                    <p className="text-caption text-muted">
                      {formatDay(e.incurredOn)}
                      {e.recurrence === 'MONTHLY' && ` · ${t(RECURRENCE_LABELS.MONTHLY)}`}
                    </p>
                    {e.note && <p className="wrap-anywhere text-caption text-muted">{e.note}</p>}
                  </div>
                  <IconButton
                    label={t('Delete the {category} expense of {amount}', {
                      category: t(CATEGORY_LABELS[e.category]),
                      amount: formatPaise(e.amountPaise),
                    })}
                    icon={<Trash2 className="h-4 w-4" aria-hidden />}
                    onClick={() => setRemoving(e)}
                  />
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {removing && (
        <ConfirmSheet
          title={t('Delete this expense?')}
          text={t('{category}, {amount}, on {day}. It stops counting in your figures.', {
            category: t(CATEGORY_LABELS[removing.category]),
            amount: formatPaise(removing.amountPaise),
            day: formatDay(removing.incurredOn),
          })}
          confirmLabel={t('Delete expense')}
          busy={busy}
          onCancel={() => setRemoving(null)}
          onConfirm={() => void remove(removing)}
        />
      )}
    </section>
  );
}

const optionsOf = (labels: Record<string, string>, t: (key: string) => string) =>
  Object.entries(labels).map(([value, label]) => ({ value, label: t(label) }));

function ExpenseForm({
  today,
  onClose,
  onSave,
}: {
  today: () => string;
  onClose: () => void;
  /** Throws when the save fails; the form then stays open with the reason. */
  onSave: (input: ExpenseInput) => Promise<void>;
}) {
  const t = useT();
  const [draft, setDraft] = useState(() => ({
    id: randomUuid(),
    category: 'OTHER' as Expense['category'],
    recurrence: 'ONE_TIME' as Expense['recurrence'],
    amount: '',
    day: today(),
    note: '',
  }));
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<{ amount?: string; day?: string; form?: string }>({});
  // A changed form is another expense, so it gets its own id; a plain retry keeps it and records the expense once.
  const patch = (change: Partial<typeof draft>) =>
    setDraft((d) => ({ ...d, ...change, id: randomUuid() }));

  async function save() {
    const amountPaise = parsePaise(draft.amount, COST_LIMITS.amountMaxPaise);
    if (!amountPaise)
      return setErrors({ amount: tr('Enter an amount in rupees, like 12 or 12.50.') });
    if (!isCostDay(draft.day, today()))
      return setErrors({ day: tr('Choose a day from 2020 up to today.') });
    setSaving(true);
    setErrors({});
    const note = draft.note.trim();
    try {
      await onSave({
        id: draft.id,
        category: draft.category,
        amountPaise,
        incurredOn: draft.day,
        recurrence: draft.recurrence,
        ...(note && { note }),
      });
    } catch (err) {
      setErrors({ form: errorText(err) });
      setSaving(false);
    }
  }

  return (
    <form
      className="mt-3 space-y-3 rounded-2xl border border-line/70 bg-surface p-3"
      aria-label={t('Add expense')}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Select
        label={t('Kind of expense')}
        value={draft.category}
        options={optionsOf(CATEGORY_LABELS, t)}
        disabled={saving}
        onChange={(category) => patch({ category: category as Expense['category'] })}
      />
      <Input
        label={t('Amount (₹)')}
        inputMode="decimal"
        value={draft.amount}
        disabled={saving}
        error={errors.amount && t(errors.amount)}
        onChange={(e) => patch({ amount: e.target.value })}
      />
      <Input
        label={t('Date')}
        type="date"
        min={COST_EARLIEST_DAY}
        max={today()}
        value={draft.day}
        disabled={saving}
        error={errors.day && t(errors.day)}
        onChange={(e) => patch({ day: e.target.value })}
      />
      <Select
        label={t('How often')}
        value={draft.recurrence}
        options={optionsOf(RECURRENCE_LABELS, t)}
        disabled={saving}
        onChange={(recurrence) => patch({ recurrence: recurrence as Expense['recurrence'] })}
      />
      {draft.recurrence === 'MONTHLY' && (
        <p className="text-caption text-muted">
          {t('The amount covers the whole calendar month of that date.')}
        </p>
      )}
      <Input
        label={t('Note')}
        hint={t('Optional')}
        value={draft.note}
        maxLength={COST_LIMITS.noteMax}
        disabled={saving}
        onChange={(e) => patch({ note: e.target.value })}
      />
      {errors.form && (
        <p role="alert" className="text-caption font-medium text-brand-700">
          {t(errors.form)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={saving}>
          {t('Save expense')}
        </Button>
        <Button variant="ghost" disabled={saving} onClick={onClose}>
          {t('Cancel')}
        </Button>
      </div>
    </form>
  );
}
