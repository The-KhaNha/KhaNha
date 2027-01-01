import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import {
  Check,
  Compass,
  Image,
  MessageCircle,
  MessageSquareWarning,
  Percent,
  Scale,
  ShoppingBag,
  Smartphone,
} from 'lucide-react';
import { Button } from '../../components/Button';
import { Card, cardClasses } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { ErrorState } from '../../components/ErrorState';
import { Input } from '../../components/Input';
import { NavRow } from '../../components/NavRow';
import { Skeleton } from '../../components/Skeleton';
import { TimeText } from '../../components/TimeText';
import { useAdminSite } from '../../features/admin/adminGate';
import { adminHref } from '../../features/admin/adminRules';
import {
  RISKY_SETTINGS,
  SETTING_FIELDS,
  SETTING_GROUPS,
  changedSettings,
  groupKeys,
  sentKeys,
  groupSummary,
  settingHint,
  toDraft,
  rankWeightsError,
  validateSetting,
  type SettingGroup,
  type SettingKey,
  type SettingsDraft,
} from '../../features/admin/settingsRules';
import { errorText } from '../../lib/errorText';
import { updateSiteSettings } from '../../services/admin';
import type { SiteSettings } from '../../types/api';
import { NotFoundPage } from '../NotFound';

const GROUP_ICONS: Record<SettingGroup, typeof Check> = {
  ordering: ShoppingBag,
  cancellation: Percent,
  complaints: MessageSquareWarning,
  banner: Image,
  discovery: Compass,
  whatsapp: MessageCircle,
  legal: Scale,
  'app-health': Smartphone,
};

/** The loading and error states of the console's one settings read. */
function WithSettings({
  rows,
  children,
}: {
  /** Skeleton rows: as many as the page will show. */
  rows: number;
  children: (settings: SiteSettings, mutate: (saved: SiteSettings) => void) => ReactNode;
}) {
  const { settings, isLoading, error, retry, mutate } = useAdminSite();
  if (isLoading)
    return (
      <Card as="section" padding="lg" aria-busy aria-label="Loading settings">
        <div className="space-y-5">
          {Array.from({ length: rows }, (_, row) => (
            <div key={row}>
              <Skeleton className="h-4 w-40" />
              <Skeleton className="mt-2 h-11 w-full rounded-control" />
            </div>
          ))}
        </div>
      </Card>
    );
  if (error || !settings)
    return (
      <ErrorState
        unreachable={error?.isUnreachable}
        code={error?.code}
        title="Settings didn't load"
        message={error?.message}
        onRetry={retry}
      />
    );
  // Groups save independently, so answers can arrive out of order: an older snapshot never replaces a newer one. The
  // stamp is the transaction's start, not the write order, so if it looks older, or another answer landed while this
  // save was out, only a fresh read knows what the row holds.
  return children(settings, (saved) =>
    mutate((current) => {
      const older = Date.parse(saved.updatedAt) < Date.parse(current.updatedAt);
      // Queued: an updater must not set state itself.
      if (older || current !== settings) queueMicrotask(retry);
      return older ? current : saved;
    }),
  );
}

/** `/admin/settings`: the groups of site_settings, each row with its current values. */
export function AdminSettingsPage() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        Apply to every store. Changes take effect on the next request.
      </p>
      <WithSettings rows={SETTING_GROUPS.length}>
        {(settings) => (
          <ul className={cardClasses('divide-y divide-line/70 overflow-hidden')}>
            {SETTING_GROUPS.map(({ id, label }) => {
              const Icon = GROUP_ICONS[id];
              return (
                <li key={id}>
                  <NavRow
                    to={`${adminHref('settings')}/${id}`}
                    icon={<Icon className="h-5 w-5" aria-hidden />}
                    label={label}
                    hint={groupSummary(id, settings)}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </WithSettings>
    </div>
  );
}

/** `/admin/settings/:group`: one group's form. */
export function AdminSettingGroupPage() {
  const { group } = useParams();
  const found = SETTING_GROUPS.find(({ id }) => id === group);
  // Held here, not in the form: a save remounts the form with the saved values.
  const [savedAt, setSavedAt] = useState<string | null>(null);
  if (!found) return <NotFoundPage />;
  const keys = groupKeys(found.id);

  return (
    <div className="space-y-4">
      <h2 className="text-title font-extrabold leading-tight">{found.label}</h2>
      <WithSettings rows={keys.length}>
        {(settings, mutate) => (
          <SettingsForm
            // Not updatedAt: another group's save must keep this draft. A change to this group's own values still
            // remounts, so an untouched field is never stale enough to be sent back over someone's change.
            key={JSON.stringify([found.id, savedAt, keys.map((key) => settings[key])])}
            keys={sentKeys(settings, keys)}
            settings={settings}
            justSaved={savedAt === settings.updatedAt}
            onSaved={(saved) => {
              setSavedAt(saved.updatedAt);
              mutate(saved);
            }}
          />
        )}
      </WithSettings>
    </div>
  );
}

const INPUT_MODE = {
  integer: 'numeric',
  decimal: 'decimal',
  semver: 'decimal',
  text: 'text',
  email: 'email',
  tel: 'tel',
} as const;

function SettingsForm({
  keys,
  settings,
  justSaved,
  onSaved,
}: {
  keys: SettingKey[];
  settings: SiteSettings;
  /** This form was just remounted by a successful save: confirm it and keep keyboard focus. */
  justSaved: boolean;
  onSaved: (settings: SiteSettings) => void;
}) {
  const [draft, setDraft] = useState<SettingsDraft>(() => toDraft(settings));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [edited, setEdited] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const savedRef = useRef<HTMLParagraphElement>(null);
  // The save remounts this form, so the focused Save button is gone: focus moves to the confirmation in the same
  // commit. A useEffect after an awaited save runs a task later, leaving focus on <body> for any key pressed meanwhile.
  useLayoutEffect(() => {
    if (justSaved) savedRef.current?.focus();
  }, [justSaved]);

  const fieldErrors: Partial<Record<SettingKey, string | null>> = Object.fromEntries(
    keys.map((key) => [key, validateSetting(key, draft[key])]),
  );
  if (keys.includes('storeRankWeightPopularity') && !fieldErrors.storeRankWeightPopularity)
    fieldErrors.storeRankWeightPopularity = rankWeightsError(draft);
  const valid = keys.every((key) => fieldErrors[key] === null);
  const changes = valid ? changedSettings(settings, draft, keys) : {};
  const dirty = Object.keys(changes).length > 0;
  const risky = RISKY_SETTINGS.filter((key) => key in changes);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!valid || !dirty || saving) return;
    if (risky.length > 0) setConfirming(true);
    else void save();
  }

  async function save() {
    setConfirming(false);
    setSaving(true);
    setSaveError(null);
    try {
      onSaved(await updateSiteSettings(changes));
    } catch (err) {
      setSaveError(errorText(err, 'Something went wrong.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card as="section" padding="lg">
      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        {keys.map((key) => (
          <Input
            key={key}
            label={SETTING_FIELDS[key].label}
            hint={settingHint(key)}
            hintPlacement="below"
            inputMode={INPUT_MODE[SETTING_FIELDS[key].kind]}
            value={draft[key]}
            error={fieldErrors[key] ?? undefined}
            onChange={(event) => {
              setEdited(true);
              setDraft((d) => ({ ...d, [key]: event.target.value }));
            }}
          />
        ))}
        {saveError && (
          <p role="alert" className="text-sm font-semibold text-brand-700">
            {saveError}
          </p>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-line/70 pt-4">
          {justSaved && !edited ? (
            <p
              ref={savedRef}
              tabIndex={-1}
              role="status"
              className="inline-flex items-center gap-1.5 text-caption font-semibold text-success-700 focus:outline-none"
            >
              <Check className="h-4 w-4" strokeWidth={2.5} aria-hidden /> Saved
            </p>
          ) : (
            <p className="text-caption text-muted">
              Last saved <TimeText iso={settings.updatedAt} withDay />
            </p>
          )}
          <Button type="submit" loading={saving} disabled={!valid || !dirty}>
            Save
          </Button>
        </div>
      </form>
      {confirming && (
        <ConfirmSheet
          title="Save these changes?"
          text="They change what people pay or receive, or which app versions still work."
          confirmLabel="Save changes"
          onConfirm={() => void save()}
          onCancel={() => setConfirming(false)}
        >
          <ul className="mt-3 space-y-1 text-body font-semibold">
            {risky.map((key) => (
              <li key={key} className="wrap-anywhere">
                {SETTING_FIELDS[key].label}: {settings[key]} → {changes[key]}
              </li>
            ))}
          </ul>
        </ConfirmSheet>
      )}
    </Card>
  );
}
