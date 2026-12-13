import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '../../components/Button';
import { IconButton } from '../../components/IconButton';
import { Input } from '../../components/Input';
import type { NewException } from '../../services/stores';
import type { ScheduleException } from '../../types/api';
import { useT, type Translate } from '../../lib/i18n';
import { useLeaveWarning } from '../../lib/useLeaveWarning';
import { TimeSelect } from './TimeSelect';
import { PRESETS, localToday, presetDraft } from './hoursRules';

const range = (e: ScheduleException, t: Translate) =>
  e.startsOn === e.endsOn ? e.startsOn : t('{from} to {to}', { from: e.startsOn, to: e.endsOn });

interface ExceptionListProps {
  exceptions: ScheduleException[];
  /** Resolves with the server's message when the add was refused, else null. */
  /** Resolves with the failure message as it came (untranslated), or null when it was added. */
  onAdd: (draft: NewException) => Promise<string | null>;
  onRemove: (id: string) => void;
  busy: boolean;
}

/** The special days: closures and one-off hours, each added from a preset and removable. */
export function ExceptionList({ exceptions, onAdd, onRemove, busy }: ExceptionListProps) {
  const t = useT();
  const [draft, setDraft] = useState<NewException | null>(null);
  const [error, setError] = useState<string | null>(null);
  // An open draft is unsaved typing: a reload asks first.
  useLeaveWarning(draft !== null);
  const patch = (p: Partial<NewException>) => setDraft((d) => d && { ...d, ...p });

  const add = async () => {
    if (!draft) return;
    const message = await onAdd(draft);
    setError(message);
    if (!message) setDraft(null);
  };

  return (
    <section aria-labelledby="special-days" className="mt-8">
      <h2 id="special-days" className="text-lg font-extrabold">
        {t('Special days')}
      </h2>
      {exceptions.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{t('No special days coming up.')}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {exceptions.map((e) => (
            <li
              key={e.id}
              className="flex items-center gap-2 rounded-2xl border border-line/70 bg-surface p-3"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{e.label}</p>
                <p className="text-sm text-muted">
                  {range(e, t)} ·{' '}
                  {e.kind === 'CLOSED'
                    ? t('Closed')
                    : t('Open {from} to {to}', { from: e.opensAt ?? '', to: e.closesAt ?? '' })}
                </p>
              </div>
              <IconButton
                label={t('Remove {name}', { name: e.label })}
                icon={<Trash2 className="h-4 w-4" aria-hidden />}
                disabled={busy}
                onClick={() => onRemove(e.id)}
              />
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {PRESETS.map(({ id, label }) => (
          <Button
            key={id}
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setError(null);
              setDraft(presetDraft(id, localToday()));
            }}
          >
            {t(label)}
          </Button>
        ))}
      </div>

      {draft && (
        <form
          className="mt-3 space-y-3 rounded-2xl border border-line/70 bg-surface p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <Input
            label={t('Label')}
            value={draft.label}
            disabled={busy}
            minLength={2}
            maxLength={60}
            required
            onChange={(e) => patch({ label: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label={t('From')}
              type="date"
              value={draft.startsOn}
              disabled={busy}
              required
              onChange={(e) =>
                patch({
                  startsOn: e.target.value,
                  endsOn: e.target.value > draft.endsOn ? e.target.value : draft.endsOn,
                })
              }
            />
            <Input
              label={t('To')}
              type="date"
              value={draft.endsOn}
              disabled={busy}
              min={draft.startsOn}
              required
              onChange={(e) => patch({ endsOn: e.target.value })}
            />
          </div>
          {draft.kind === 'SPECIAL_HOURS' && (
            <div className="flex items-center gap-2">
              <TimeSelect
                label={t('Special hours open')}
                value={draft.opensAt ?? ''}
                disabled={busy}
                onChange={(opensAt) => patch({ opensAt })}
              />
              <span className="text-muted" aria-hidden>
                {t('to')}
              </span>
              <TimeSelect
                label={t('Special hours close')}
                value={draft.closesAt ?? ''}
                disabled={busy}
                onChange={(closesAt) => patch({ closesAt })}
              />
            </div>
          )}
          {error && (
            <p role="alert" className="text-caption font-medium text-brand-700">
              {t(error)}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" loading={busy}>
              {t('Add special day')}
            </Button>
            <Button variant="ghost" onClick={() => setDraft(null)}>
              {t('Cancel')}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
