import { useRef, useState } from 'react';
import { ToggleLeft } from 'lucide-react';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Skeleton } from '../../components/Skeleton';
import { Button } from '../../components/Button';
import { Switch } from '../../components/Switch';
import { TimeText } from '../../components/TimeText';
import { cn } from '../../lib/cn';
import { errorText } from '../../lib/errorText';
import { useResource } from '../../lib/useResource';
import { fetchFeatureFlags, setFeatureFlag, setFeatureFlagRules } from '../../services/admin';
import type { FeatureFlag, FlagRules } from '../../types/api';
import { FlagRulesSheet } from './FlagRulesSheet';
import { flagName, flagRulesSummary, flagSummary, sortFlags } from './flagRules';
import { useMfaRecheck } from './adminGate';

/** `/admin/flags`: every feature flag with its switch and who it reaches. Turning one off asks first; the description says what stops. */
export function FeatureSwitches() {
  const { data, isLoading, error, reload, mutate } = useResource(fetchFeatureFlags, {
    key: 'admin:flags',
  });
  useMfaRecheck(error);
  const [asking, setAsking] = useState<FeatureFlag | null>(null);
  // A new object each time the editor opens: a save that lands late closes only the editor that sent it.
  const [editing, setEditing] = useState<{ flag: FeatureFlag } | null>(null);
  // Flags whose rules save is still out, even with its sheet closed: a second change could be answered first.
  const [savingRules, setSavingRules] = useState<string[]>([]);
  const listStale = useRef(false);
  const [saving, setSaving] = useState<{ key: string; enabled: boolean } | null>(null);
  const [failed, setFailed] = useState<{ key: string; text: string } | null>(null);

  if (error?.code === 'MFA_REQUIRED') return null;

  async function flip({ key }: FeatureFlag, enabled: boolean) {
    setSaving({ key, enabled });
    setFailed(null);
    try {
      const saved = await setFeatureFlag(key, enabled);
      mutate((flags) => flags.map((flag) => (flag.key === key ? saved : flag)));
    } catch (err) {
      setFailed({ key, text: errorText(err, 'Something went wrong.') });
      // The change may have been saved and only its answer lost, so show what is stored.
      reload();
    } finally {
      setSaving(null);
      setAsking(null);
    }
  }

  /** Throws on failure: the sheet shows why and stays open. */
  async function saveRules(session: { flag: FeatureFlag }, rules: FlagRules) {
    const { key } = session.flag;
    setSavingRules((keys) => [...keys, key]);
    try {
      const saved = await setFeatureFlagRules(key, rules);
      mutate((flags) => flags.map((flag) => (flag.key === key ? saved : flag)));
      // The reload after an earlier failed save may have failed too, and mutate() keeps that error.
      if (listStale.current) {
        listStale.current = false;
        reload();
      }
      setEditing((current) => (current === session ? null : current));
    } catch (err) {
      // As in flip: the change may have been saved and only its answer lost.
      listStale.current = true;
      reload();
      throw err;
    } finally {
      setSavingRules((keys) => keys.filter((k) => k !== key));
    }
  }

  return (
    <section aria-label="Feature switches" className="space-y-4">
      <p className="text-sm text-muted">
        Turn a feature on or off, and choose who gets it. It can take a minute to reach everyone,
        and a screen that is already open keeps the old setting until it is opened again.
      </p>
      {isLoading ? (
        <div aria-busy aria-label="Loading feature switches">
          <Skeleton className="h-11 w-full rounded-control" />
          <Skeleton className="mt-4 h-11 w-full rounded-control" />
        </div>
      ) : error || !data ? (
        <ErrorState
          compact
          unreachable={error?.isUnreachable}
          title="Feature switches didn't load"
          message={error?.message}
          onRetry={reload}
        />
      ) : data.length === 0 ? (
        <EmptyState
          icon={ToggleLeft}
          tone="neutral"
          title="No feature switches"
          description="A feature that can be switched off shows here."
        />
      ) : (
        <>
          <p className="text-sm font-semibold">{flagSummary(data)}</p>
          <ul className="divide-y divide-line/70">
            {sortFlags(data).map((flag) => (
              <li key={flag.key} className="py-4 first:pt-0 last:pb-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 wrap-anywhere">
                    <h2 className="font-bold">{flagName(flag.key)}</h2>
                    <p className="mt-1 text-sm text-muted">{flag.description}</p>
                    <p
                      className={cn(
                        'mt-1 text-sm font-semibold',
                        flag.rules === null && 'rounded-control bg-gold-50 px-3 py-2 text-gold-700',
                      )}
                    >
                      {flagRulesSummary(flag.rules)}
                    </p>
                    {flag.updatedByName && (
                      <p className="mt-1 text-caption text-muted">
                        Changed by {flag.updatedByName}, <TimeText iso={flag.updatedAt} withDay />
                      </p>
                    )}
                  </div>
                  <Switch
                    label={flagName(flag.key)}
                    checked={
                      saving?.key === flag.key
                        ? saving.enabled
                        : flag.enabled && flag.rules !== null
                    }
                    onChange={(next) => {
                      // Ignored rather than disabled: a disabled switch would drop keyboard focus mid-save.
                      if (saving || savingRules.includes(flag.key)) return;
                      if (next) void flip(flag, true);
                      else setAsking(flag);
                    }}
                  />
                </div>
                <Button
                  variant="ghost"
                  className="mt-1"
                  aria-label={`Edit rules for ${flagName(flag.key)}`}
                  onClick={() => {
                    if (!saving && !savingRules.includes(flag.key)) setEditing({ flag });
                  }}
                >
                  Edit rules
                </Button>
                {savingRules.includes(flag.key) && (
                  <p role="status" className="mt-2 text-sm text-muted">
                    Saving rules…
                  </p>
                )}
                {failed?.key === flag.key && (
                  <p role="alert" className="mt-2 text-sm font-semibold text-brand-700">
                    {failed.text}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {editing && (
        <FlagRulesSheet
          flag={editing.flag}
          onSave={(rules) => saveRules(editing, rules)}
          onClose={() => setEditing(null)}
        />
      )}
      {asking && (
        <ConfirmSheet
          title={`Turn off ${flagName(asking.key)}?`}
          text={`${asking.description} Orders already placed are kept.`}
          confirmLabel="Turn off"
          busy={saving !== null}
          onConfirm={() => void flip(asking, false)}
          onCancel={() => setAsking(null)}
        />
      )}
    </section>
  );
}
