import { useState } from 'react';
import { ToggleLeft } from 'lucide-react';
import { Card } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Skeleton } from '../../components/Skeleton';
import { Switch } from '../../components/Switch';
import { TimeText } from '../../components/TimeText';
import { errorText } from '../../lib/errorText';
import { useResource } from '../../lib/useResource';
import { fetchFeatureFlags, setFeatureFlag } from '../../services/admin';
import type { FeatureFlag } from '../../types/api';
import { flagLimit, flagName } from './flagRules';
import { useMfaRecheck } from './adminGate';

/** `/admin`: every feature flag with its switch. Turning one off asks first; the description says what stops. */
export function FeatureSwitches() {
  const { data, isLoading, error, reload, mutate } = useResource(fetchFeatureFlags, {
    key: 'admin:flags',
  });
  useMfaRecheck(error);
  const [asking, setAsking] = useState<FeatureFlag | null>(null);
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

  return (
    <section aria-label="Feature switches" className="space-y-4">
      <div>
        <h2 className="text-xl font-extrabold">Feature switches</h2>
        <p className="mt-1 text-sm text-muted">
          Turn a feature on or off for everyone. It can take a minute to reach everyone, and a
          screen that is already open keeps the old setting until it is opened again.
        </p>
      </div>
      {isLoading ? (
        <Card as="section" padding="lg" aria-busy aria-label="Loading feature switches">
          <Skeleton className="h-11 w-full rounded-control" />
          <Skeleton className="mt-4 h-11 w-full rounded-control" />
        </Card>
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
        <Card as="section" padding="lg">
          <ul className="divide-y divide-line/70">
            {data.map((flag) => {
              const limit = flagLimit(flag.rules);
              return (
                <li key={flag.key} className="py-4 first:pt-0 last:pb-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 wrap-anywhere">
                      <h3 className="font-bold">{flagName(flag.key)}</h3>
                      <p className="mt-1 text-sm text-muted">{flag.description}</p>
                      {limit && <p className="mt-1 text-sm font-semibold">{limit}</p>}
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
                        if (saving) return;
                        if (next) void flip(flag, true);
                        else setAsking(flag);
                      }}
                    />
                  </div>
                  {failed?.key === flag.key && (
                    <p role="alert" className="mt-2 text-sm font-semibold text-brand-700">
                      {failed.text}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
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
