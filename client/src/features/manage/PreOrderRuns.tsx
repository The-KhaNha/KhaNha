import { useState } from 'react';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { TimeText } from '../../components/TimeText';
import { errorText } from '../../lib/errorText';
import { useT } from '../../lib/i18n';
import { changeOrderWindowRun, type RunChange } from '../../services/preOrders';
import type { OrderWindow, OrderWindowRun } from '../../types/api';
import { DaysBeforeSelect } from './DaysBeforeSelect';
import { daysFrom, timesProblem } from './preOrderRules';
import { TimeSelect } from './TimeSelect';

/** How many runs the form lists: "the next four". */
const RUNS_SHOWN = 4;

interface PreOrderRunsProps {
  storeId: string;
  window: OrderWindow;
  /** After any change: the pre-order is read again. */
  onChanged: () => void;
}

/** The pre-order's next four runs, each skippable and movable alone ("a holiday"). */
export function PreOrderRuns({ storeId, window: w, onChanged }: PreOrderRunsProps) {
  const t = useT();
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runs = w.runs.slice(0, RUNS_SHOWN);

  const change = async (run: OrderWindowRun, body: RunChange): Promise<boolean> => {
    setBusy(run.id);
    setError(null);
    try {
      await changeOrderWindowRun(storeId, w.id, run.id, body);
      onChanged();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="mt-5" aria-labelledby="po-runs">
      <h3 id="po-runs" className="text-body font-extrabold">
        {t('Next pickups')}
      </h3>
      {runs.length === 0 && (
        <p className="mt-2 text-sm text-muted">{t('No pickups are planned yet.')}</p>
      )}
      <ul className="mt-2 space-y-2">
        {runs.map((run) => (
          <li key={run.id} className="rounded-xl border border-line bg-surface p-3">
            <p className="font-semibold">
              <TimeText iso={run.pickupFrom} withDay />
              {' – '}
              <TimeText iso={run.pickupUntil} />
            </p>
            <p className="text-caption text-muted">
              {run.skipped ? t('Skipped') : t('{count} orders', { count: run.orderCount })}
              {run.changed && !run.skipped ? ` · ${t('Changed')}` : ''}
            </p>
            {editing === run.id ? (
              <RunEditor
                run={run}
                busy={busy === run.id}
                onCancel={() => setEditing(null)}
                onSave={async (body) => {
                  if (await change(run, body)) setEditing(null);
                }}
              />
            ) : (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  wrap
                  disabled={busy !== null}
                  onClick={() => setEditing(run.id)}
                >
                  {t('Change this one')}
                </Button>
                <Button
                  variant="ghost"
                  wrap
                  loading={busy === run.id}
                  disabled={busy !== null}
                  onClick={() => change(run, { skipped: !run.skipped })}
                >
                  {run.skipped ? t('Bring it back') : t('Skip')}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-2 text-caption font-medium text-brand-700">
          {t(error)}
        </p>
      )}
    </section>
  );
}

/** One run's own day and times, starting from the run's. */
function RunEditor({
  run,
  busy,
  onSave,
  onCancel,
}: {
  run: OrderWindowRun;
  busy: boolean;
  onSave: (body: RunChange) => void;
  onCancel: () => void;
}) {
  const t = useT();
  // From the run as it stands (a run moved before keeps its own times), never the pre-order's defaults.
  const [v, setV] = useState({ pickupOn: run.pickupOn, ...run.local });
  const set = (patch: Partial<typeof v>) => setV((s) => ({ ...s, ...patch }));
  const opening =
    v.opensDaysBefore !== run.local.opensDaysBefore || v.opensAt !== run.local.opensAt;
  // Left out, the opening stays the instant it is: from a moved pickup day it is that many more days before.
  const problem = timesProblem(
    opening
      ? v
      : { ...v, opensDaysBefore: run.local.opensDaysBefore + daysFrom(run.pickupOn, v.pickupOn) },
  );
  return (
    <div className="mt-3 space-y-3">
      <Input
        label={t('Pickup date')}
        type="date"
        value={v.pickupOn}
        onChange={(e) => set({ pickupOn: e.target.value })}
      />
      <div className="flex gap-3">
        <TimeSelect
          label={t('Pickup from')}
          value={v.pickupFrom}
          onChange={(pickupFrom) => set({ pickupFrom })}
        />
        <TimeSelect
          label={t('Pickup until')}
          value={v.pickupUntil}
          onChange={(pickupUntil) => set({ pickupUntil })}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <DaysBeforeSelect
          label={t('Orders open')}
          value={v.opensDaysBefore}
          onChange={(opensDaysBefore) => set({ opensDaysBefore })}
        />
        <TimeSelect
          label={t('Orders open at')}
          value={v.opensAt}
          onChange={(opensAt) => set({ opensAt })}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <DaysBeforeSelect
          label={t('Orders close')}
          value={v.cutoffDaysBefore}
          onChange={(cutoffDaysBefore) => set({ cutoffDaysBefore })}
        />
        <TimeSelect
          label={t('Orders close at')}
          value={v.cutoffAt}
          onChange={(cutoffAt) => set({ cutoffAt })}
        />
      </div>
      {problem && <p className="text-caption text-muted">{t(problem.key, problem.vars)}</p>}
      <div className="flex flex-wrap gap-2">
        <Button
          wrap
          loading={busy}
          disabled={!!problem || v.pickupOn === ''}
          onClick={() => {
            // The opening goes only when changed: left out, the run keeps its own, to the second and however far ahead.
            const { opensDaysBefore: _days, opensAt: _at, ...rest } = v;
            onSave(opening ? v : rest);
          }}
        >
          {t('Save this pickup')}
        </Button>
        <Button variant="ghost" wrap disabled={busy} onClick={onCancel}>
          {t('Cancel')}
        </Button>
      </div>
    </div>
  );
}
