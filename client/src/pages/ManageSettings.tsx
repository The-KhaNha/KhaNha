import { useState, type FormEvent } from 'react';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { ErrorState } from '../components/ErrorState';
import { Input } from '../components/Input';
import { Skeleton } from '../components/Skeleton';
import {
  EDITED_SETTING_KEYS,
  type EditedSettingKey,
  STORE_SETTING_FIELDS,
  STORE_SETTING_KEYS,
  changedStoreSettings,
  toStoreDraft,
  validateDraftField,
} from '../features/manage/storeSettingsRules';
import { ETA_FIELDS, ETA_KEYS, etaExample } from '../features/manage/etaRules';
import { useStoreSettings } from '../features/manage/useManage';
import { ApiError } from '../services/api';
import { updateStoreSettings } from '../services/manage';
import type { StoreSettings } from '../types/api';
import { formatPrepRange } from '../lib/format';
import { useLeaveWarning } from '../lib/useLeaveWarning';

/** `/manage/:storeSlug/settings`: the store's four limits and its wait time. Not persisted: it is the manager's own data. */
export function ManageSettingsTab({ storeId }: { storeId: string }) {
  const { data, isLoading, error, reload, mutate } = useStoreSettings(storeId);
  if (isLoading)
    return (
      <Card as="section" padding="lg" className="mt-4" aria-busy aria-label="Loading settings">
        <Skeleton className="h-11 w-full rounded-control" />
      </Card>
    );
  if (error || !data)
    return (
      <ErrorState
        compact
        unreachable={error?.isUnreachable}
        title="Settings didn't load"
        message={error?.message}
        onRetry={reload}
      />
    );
  return <SettingsForm storeId={storeId} settings={data} onSaved={(s) => mutate(() => s)} />;
}

function SettingsForm({
  storeId,
  settings,
  onSaved,
}: {
  storeId: string;
  settings: StoreSettings;
  onSaved: (s: StoreSettings) => void;
}) {
  const [draft, setDraft] = useState(() => toStoreDraft(settings));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const valid = EDITED_SETTING_KEYS.every((k) => validateDraftField(k, draft) === null);
  const changes = valid ? changedStoreSettings(settings, draft) : {};
  const dirty = Object.keys(changes).length > 0;
  // Unsaved edits are judged on the raw draft, not `changes`: an emptied input makes the draft invalid and `changes`
  // empty, which must not silence the warning for the other edited fields.
  const loaded = toStoreDraft(settings);
  useLeaveWarning(EDITED_SETTING_KEYS.some((k) => draft[k] !== loaded[k]));

  const example = etaExample(draft);

  /** One numeric input: the limits judged by shape, the wait time by its bounds (storeSettingsRules). */
  const field = (key: EditedSettingKey, { label, hint }: { label: string; hint: string }) => (
    <Input
      key={key}
      label={label}
      hint={hint}
      hintPlacement="below"
      inputMode="numeric"
      value={draft[key]}
      // Locked while saving, so "Saved" never stands beside a value the request did not carry.
      disabled={saving}
      error={validateDraftField(key, draft) ?? undefined}
      onChange={(e) => {
        setSaved(false);
        setSaveError(null);
        setDraft((d) => ({ ...d, [key]: e.target.value }));
      }}
    />
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || !dirty || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      onSaved(await updateStoreSettings(storeId, changes));
      setSaved(true);
    } catch (err) {
      // A 400 carries the API's own bounds ("must be between 1 and 50"): shown as it is.
      setSaveError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card as="section" padding="lg" className="mt-4">
      <form onSubmit={submit} noValidate className="space-y-5">
        {STORE_SETTING_KEYS.map((key) => field(key, STORE_SETTING_FIELDS[key]))}
        <fieldset className="space-y-5 border-t border-line/70 pt-4">
          <legend className="text-sm font-extrabold text-ink">Wait time</legend>
          <p className="text-caption text-muted">
            What customers are told: "Ready in ~…" comes from these.
          </p>
          {ETA_KEYS.map((key) => field(key, ETA_FIELDS[key]))}
          {example && (
            <p
              role="status"
              className="rounded-control bg-brand-50 px-3 py-2 text-sm font-semibold"
            >
              With 4 orders ahead, a 2-item order shows {formatPrepRange(example.low, example.high)}
            </p>
          )}
        </fieldset>
        {saveError && (
          <p role="alert" className="text-sm font-semibold text-brand-700">
            {saveError}
          </p>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-line/70 pt-4">
          <p role="status" className="text-caption font-semibold text-success-700">
            {saved ? 'Saved' : ''}
          </p>
          <Button type="submit" loading={saving} disabled={!valid || !dirty}>
            Save
          </Button>
        </div>
      </form>
    </Card>
  );
}
