import { useId, useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { ErrorState } from '../../components/ErrorState';
import { Input } from '../../components/Input';
import { Sheet } from '../../components/Sheet';
import { Skeleton } from '../../components/Skeleton';
import { errorText } from '../../lib/errorText';
import type { FeatureFlag, FlagRules, Role } from '../../types/api';
import { useStores } from '../stores/useStores';
import { flagName, parseRules, ROLE_LABELS, rulesDraft, unsupportedReason } from './flagRules';

/** A longer café list gets a search box. */
const SEARCH_FROM = 8;

const toggle = <T,>(list: T[], value: T) =>
  list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

function Check({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
  // On the input itself: the sheet's focus trap does not see a disabled fieldset.
  disabled: boolean;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-body font-semibold has-disabled:cursor-default has-disabled:opacity-50">
      <input
        type="checkbox"
        className="h-5 w-5 shrink-0 accent-brand-500"
        checked={checked}
        onChange={onChange}
        disabled={disabled}
      />
      <span className="min-w-0 wrap-anywhere">{label}</span>
    </label>
  );
}

/** Edits who a flag reaches. The rules narrow each other (café AND role AND percentage). */
export function FlagRulesSheet({
  flag,
  onSave,
  onClose,
}: {
  flag: FeatureFlag;
  onSave: (rules: FlagRules) => Promise<void>;
  onClose: () => void;
}) {
  const titleId = useId();
  const { stores, error, retry } = useStores();
  const [draft, setDraft] = useState(() => rulesDraft(flag.rules));
  const [search, setSearch] = useState('');
  const [problems, setProblems] = useState<{ storesError?: string; percentError?: string }>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  async function send(rules: FlagRules) {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await onSave(rules);
    } catch (err) {
      setFailed(errorText(err, 'Something went wrong.'));
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = parseRules(draft, flag.supportedRules);
    if ('rules' in parsed) {
      setProblems({});
      void send(parsed.rules);
    } else setProblems(parsed);
  }

  // Public names of the open cafés. A rule may hold one that is not listed (closed down, not published): it stays,
  // and stays untickable, or saving would silently drop it.
  const options = (stores ?? []).map((store) => ({
    id: store.id,
    label: store.brand.name === store.name ? store.name : `${store.brand.name}: ${store.name}`,
  }));
  if (stores)
    for (const id of rulesDraft(flag.rules).storeIds)
      if (!options.some((option) => option.id === id))
        options.push({ id, label: `Unlisted café (${id.slice(0, 8)})` });
  const needle = search.trim().toLowerCase();
  const shown = options.filter((option) => option.label.toLowerCase().includes(needle));

  const noStores = unsupportedReason(flag, 'storeIds');
  const noRoles = unsupportedReason(flag, 'roles');
  const noPercent = unsupportedReason(flag, 'percent');

  return (
    <Sheet
      labelledBy={titleId}
      onClose={onClose}
      locked={busy}
      className="max-h-[90dvh] overflow-y-auto overscroll-contain"
    >
      <h2 id={titleId} className="text-title font-extrabold leading-tight">
        Who gets {flagName(flag.key)}?
      </h2>
      <p className="mt-2 text-sm text-muted">
        Leave a part empty to not limit by it; the parts you fill all have to match. A greyed part
        can't be used with this switch.
      </p>
      <form noValidate onSubmit={submit} className="mt-4 space-y-5">
        <fieldset disabled={!!noStores}>
          <legend className="text-sm font-semibold">
            Cafés ({draft.storeIds.length || 'all'})
          </legend>
          {noStores && <p className="text-sm text-muted">{noStores}</p>}
          {!stores && error ? (
            <ErrorState
              compact
              unreachable={error.isUnreachable}
              title="Cafés didn't load"
              message={error.message}
              onRetry={retry}
            />
          ) : !stores ? (
            <div aria-busy aria-label="Loading cafés">
              <Skeleton className="mt-2 h-11 w-full rounded-control" />
            </div>
          ) : (
            <>
              {options.length > SEARCH_FROM && (
                <Input
                  label="Find a café"
                  type="search"
                  className="mt-2 [&_input:disabled]:opacity-50"
                  value={search}
                  disabled={!!noStores}
                  onChange={(e) => setSearch(e.target.value)}
                />
              )}
              <ul className="mt-1 max-h-56 overflow-y-auto">
                {shown.map(({ id, label }) => (
                  <li key={id}>
                    <Check
                      label={label}
                      checked={draft.storeIds.includes(id)}
                      disabled={!!noStores}
                      onChange={() => setDraft((d) => ({ ...d, storeIds: toggle(d.storeIds, id) }))}
                    />
                  </li>
                ))}
              </ul>
              {shown.length === 0 && <p className="text-sm text-muted">No café matches.</p>}
            </>
          )}
          {problems.storesError && (
            <p role="alert" className="mt-1 text-sm font-semibold text-brand-700">
              {problems.storesError}
            </p>
          )}
        </fieldset>
        <fieldset disabled={!!noRoles}>
          <legend className="text-sm font-semibold">Account types</legend>
          {noRoles && <p className="text-sm text-muted">{noRoles}</p>}
          {(Object.keys(ROLE_LABELS) as Role[])
            // STAFF only when a stored rule already names it, so it can be unticked.
            .filter((role) => role !== 'STAFF' || flag.rules?.roles?.includes(role))
            .map((role) => (
              <Check
                key={role}
                label={ROLE_LABELS[role]}
                checked={draft.roles.includes(role)}
                disabled={!!noRoles}
                onChange={() => setDraft((d) => ({ ...d, roles: toggle(d.roles, role) }))}
              />
            ))}
        </fieldset>
        <Input
          label="Percentage of signed-in people"
          hint={noPercent ?? 'Empty = everyone'}
          disabled={!!noPercent}
          hintPlacement={noPercent ? 'below' : 'inline'}
          className="[&_input:disabled]:opacity-50"
          inputMode="numeric"
          value={draft.percent}
          error={problems.percentError}
          onChange={(e) => setDraft((d) => ({ ...d, percent: e.target.value }))}
        />
        {failed && (
          <p role="alert" className="text-sm font-semibold text-brand-700">
            {failed}
          </p>
        )}
        <div className="space-y-2 pb-2">
          <Button type="submit" size="lg" fullWidth loading={busy}>
            Save rules
          </Button>
          <Button size="lg" fullWidth variant="secondary" disabled={busy} onClick={() => send({})}>
            Clear rules (everyone)
          </Button>
          <Button size="lg" fullWidth variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
