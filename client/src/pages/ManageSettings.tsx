import { useState, type FormEvent } from 'react';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { ErrorState } from '../components/ErrorState';
import { Input } from '../components/Input';
import { Skeleton } from '../components/Skeleton';
import { Switch } from '../components/Switch';
import {
  EDITED_SETTING_KEYS,
  PICKUP_WINDOW_FIELD,
  PICKUP_WINDOW_KEY,
  type EditedSettingKey,
  STORE_SETTING_FIELDS,
  STORE_SETTING_KEYS,
  changedStoreSettings,
  toStoreDraft,
  validateDraftField,
} from '../features/manage/storeSettingsRules';
import { ETA_FIELDS, ETA_KEYS, etaExample } from '../features/manage/etaRules';
import {
  ACCEPTANCE_FIELDS,
  ACCEPTANCE_MODES,
  ACCEPTANCE_NUMBER_KEYS,
  changedAcceptance,
  toAcceptanceDraft,
  validateAcceptanceField,
} from '../features/manage/acceptanceRules';
import { useStoreSettings } from '../features/manage/useManage';
import { useStoreFeatures } from '../features/stores/useStores';
import { updateStoreSettings } from '../services/manage';
import type { StoreSettings } from '../types/api';
import { formatPrepRange } from '../lib/format';
import { errorText } from '../lib/errorText';
import { tr, useT } from '../lib/i18n';
import { useLeaveWarning } from '../lib/useLeaveWarning';

/** `/manage/:storeSlug/settings`: the store's limits, its prep grouping and its wait time. Not persisted: it is the manager's own data. */
export function ManageSettingsTab({ storeId }: { storeId: string }) {
  const t = useT();
  const { data, isLoading, error, reload, mutate } = useStoreSettings(storeId);
  // Store-aware, like the board: the acceptance settings show only where the flag is on for this store.
  // A failed read is not "off": the form stays usable and the acceptance part offers Retry instead of vanishing.
  const flags = useStoreFeatures(storeId);
  const acceptance = flags.features?.acceptance_flow === true;
  const acceptanceState = flags.features ? 'ready' : flags.failed ? 'failed' : 'loading';
  if (isLoading)
    return (
      <Card as="section" padding="lg" className="mt-4" aria-busy aria-label={t('Loading settings')}>
        <Skeleton className="h-11 w-full rounded-control" />
      </Card>
    );
  if (error || !data)
    return (
      <ErrorState
        compact
        unreachable={error?.isUnreachable}
        title={t("Settings didn't load")}
        message={error?.message}
        onRetry={reload}
      />
    );
  return (
    <>
      {flags.features?.whatsapp_chat === true && (
        <SettingSwitch
          storeId={storeId}
          setting="whatsappInboxEnabled"
          on={data.whatsappInboxEnabled}
          title={tr('WhatsApp inbox')}
          body={tr(
            'On: customers who tap “Message the café” on WhatsApp write to the café’s WhatsApp chats, opened from the board.',
          )}
          // Each save merges only the field it owns, so a late response cannot restore another's stale value.
          onSaved={(s) => mutate((d) => ({ ...d, whatsappInboxEnabled: s.whatsappInboxEnabled }))}
        />
      )}
      <SettingSwitch
        storeId={storeId}
        setting="allowOrderNotes"
        on={data.allowOrderNotes}
        title={tr('Order notes')}
        body={tr(
          'On: customers can add a note to an order or a line (“less spicy”). A pre-order also needs its own switch on.',
        )}
        onSaved={(s) => mutate((d) => ({ ...d, allowOrderNotes: s.allowOrderNotes }))}
      />
      <SettingsForm
        storeId={storeId}
        settings={data}
        acceptance={acceptance}
        acceptanceState={acceptanceState}
        onRetryFeatures={flags.retry}
        onSaved={(s) =>
          mutate((d) => ({
            ...s,
            whatsappInboxEnabled: d.whatsappInboxEnabled,
            allowOrderNotes: d.allowOrderNotes,
          }))
        }
      />
    </>
  );
}

/**
 * A store switch saved as it flips: "Message the café" into the staff inbox (P7-B.3b; off, the WhatsApp bot offers only
 * the café's own number, or nothing), and order notes (P7-B.5).
 */
function SettingSwitch({
  storeId,
  setting,
  on,
  title,
  body,
  onSaved,
}: {
  storeId: string;
  setting: 'whatsappInboxEnabled' | 'allowOrderNotes';
  on: boolean;
  title: string;
  body: string;
  onSaved: (s: StoreSettings) => void;
}) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function flip(next: boolean) {
    setSaving(true);
    setError(null);
    try {
      onSaved(await updateStoreSettings(storeId, { [setting]: next }));
    } catch (err) {
      setError(errorText(err, tr('Something went wrong.')));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card as="section" padding="md" className="mt-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{t(title)}</p>
          <p className="text-caption text-muted">{t(body)}</p>
        </div>
        <Switch
          checked={on}
          label={t(title)}
          disabled={saving}
          onChange={(next) => void flip(next)}
        />
      </div>
      {error && (
        <p role="alert" className="mt-2 text-caption font-medium text-brand-700">
          {t(error)}
        </p>
      )}
    </Card>
  );
}

function SettingsForm({
  storeId,
  settings,
  acceptance,
  acceptanceState,
  onRetryFeatures,
  onSaved,
}: {
  storeId: string;
  settings: StoreSettings;
  acceptance: boolean;
  acceptanceState: 'ready' | 'loading' | 'failed';
  onRetryFeatures: () => void;
  onSaved: (s: StoreSettings) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(() => toStoreDraft(settings));
  const [accDraft, setAccDraft] = useState(() => toAcceptanceDraft(settings));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const accValid =
    !acceptance ||
    ACCEPTANCE_NUMBER_KEYS.every((k) => validateAcceptanceField(k, accDraft[k], t) === null);
  const valid =
    accValid && EDITED_SETTING_KEYS.every((k) => validateDraftField(k, draft, t) === null);
  const changes = valid
    ? {
        ...changedStoreSettings(settings, draft),
        ...(acceptance ? changedAcceptance(settings, accDraft) : {}),
      }
    : {};
  const dirty = Object.keys(changes).length > 0;
  // Unsaved edits are judged on the raw draft, not `changes`: an emptied input makes the draft invalid and `changes`
  // empty, which must not silence the warning for the other edited fields.
  const loaded = toStoreDraft(settings);
  const loadedAcc = toAcceptanceDraft(settings);
  useLeaveWarning(
    EDITED_SETTING_KEYS.some((k) => draft[k] !== loaded[k]) ||
      (acceptance && JSON.stringify(accDraft) !== JSON.stringify(loadedAcc)),
  );

  const example = etaExample(draft);

  /** One numeric input: the limits judged by shape, the wait time by its bounds (storeSettingsRules). */
  const field = (key: EditedSettingKey, { label, hint }: { label: string; hint: string }) => (
    <Input
      key={key}
      label={t(label)}
      hint={t(hint)}
      hintPlacement="below"
      inputMode="numeric"
      value={draft[key]}
      // Locked while saving, so "Saved" never stands beside a value the request did not carry.
      disabled={saving}
      error={validateDraftField(key, draft, t) ?? undefined}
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
      const next = await updateStoreSettings(storeId, changes);
      onSaved(next);
      // The server's normalised values (`0120` is stored as 120), so the draft equals what is loaded and the leave
      // warning goes quiet.
      setDraft(toStoreDraft(next));
      setAccDraft(toAcceptanceDraft(next));
      setSaved(true);
    } catch (err) {
      // A 400 carries the API's own bounds ("must be between 1 and 50"): kept as it is, drawn through t().
      setSaveError(errorText(err, tr('Something went wrong.')));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card as="section" padding="lg" className="mt-4">
      <form onSubmit={submit} noValidate className="space-y-5">
        {STORE_SETTING_KEYS.map((key) => field(key, STORE_SETTING_FIELDS[key]))}
        <fieldset className="space-y-5 border-t border-line/70 pt-4">
          <legend className="text-sm font-extrabold text-ink">{t('Wait time')}</legend>
          <p className="text-caption text-muted">
            {t('What customers are told: “Ready in ~…” comes from these.')}
          </p>
          {ETA_KEYS.map((key) => field(key, ETA_FIELDS[key]))}
          {example && (
            <p
              role="status"
              className="rounded-control bg-brand-50 px-3 py-2 text-sm font-semibold"
            >
              {t('With 4 orders ahead, a 2-item order shows {range}', {
                range: formatPrepRange(example.low, example.high),
              })}
            </p>
          )}
        </fieldset>
        <fieldset className="space-y-5 border-t border-line/70 pt-4">
          <legend className="text-sm font-extrabold text-ink">{t('Pickup')}</legend>
          {field(PICKUP_WINDOW_KEY, PICKUP_WINDOW_FIELD)}
        </fieldset>
        {acceptanceState === 'loading' && (
          <div aria-busy aria-label={t('Loading settings')}>
            <Skeleton className="h-11 w-full rounded-control" />
          </div>
        )}
        {acceptanceState === 'failed' && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 border-t border-line/70 pt-4"
          >
            <p className="text-caption text-muted">{t("Acceptance settings didn't load")}</p>
            <Button type="button" variant="secondary" onClick={onRetryFeatures}>
              {t('Retry')}
            </Button>
          </div>
        )}
        {acceptance && (
          <fieldset className="space-y-5 border-t border-line/70 pt-4">
            <legend className="text-sm font-extrabold text-ink">{t('Accepting orders')}</legend>
            <p className="text-caption text-muted">
              {t(
                'Whether the café confirms a paid order before it starts. A refund is automatic if it does not.',
              )}
            </p>
            <div role="radiogroup" aria-label={t('When to ask')} className="space-y-1">
              {ACCEPTANCE_MODES.map((m) => (
                <label key={m.value} className="flex min-h-11 items-center gap-3 text-body">
                  <input
                    type="radio"
                    name="acceptanceMode"
                    className="h-5 w-5 accent-brand-500"
                    checked={accDraft.acceptanceMode === m.value}
                    disabled={saving}
                    onChange={() => {
                      setSaved(false);
                      setSaveError(null);
                      setAccDraft((d) => ({ ...d, acceptanceMode: m.value }));
                    }}
                  />
                  {t(m.label)}
                </label>
              ))}
            </div>
            {ACCEPTANCE_NUMBER_KEYS.map((key) => (
              <Input
                key={key}
                label={t(ACCEPTANCE_FIELDS[key].label)}
                hint={t(ACCEPTANCE_FIELDS[key].hint)}
                hintPlacement="below"
                inputMode="numeric"
                value={accDraft[key]}
                disabled={saving}
                error={validateAcceptanceField(key, accDraft[key], t) ?? undefined}
                onChange={(e) => {
                  setSaved(false);
                  setSaveError(null);
                  setAccDraft((d) => ({ ...d, [key]: e.target.value }));
                }}
              />
            ))}
          </fieldset>
        )}
        {saveError && (
          <p role="alert" className="text-sm font-semibold text-brand-700">
            {t(saveError)}
          </p>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-line/70 pt-4">
          <p role="status" className="text-caption font-semibold text-success-700">
            {saved ? t('Saved') : ''}
          </p>
          <Button type="submit" loading={saving} disabled={!valid || !dirty}>
            {t('Save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
