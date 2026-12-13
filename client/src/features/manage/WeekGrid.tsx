import { useState } from 'react';
import { Copy, Plus, X } from 'lucide-react';
import { Button } from '../../components/Button';
import { IconButton } from '../../components/IconButton';
import { useT } from '../../lib/i18n';
import { CopyDaysSheet } from './CopyDaysSheet';
import { TimeSelect } from './TimeSelect';
import {
  DAYS,
  MAX_INTERVALS_PER_DAY,
  addInterval,
  canAddInterval,
  copyDayTo,
  editInterval,
  removeInterval,
  type Week,
} from './hoursRules';

interface WeekGridProps {
  week: Week;
  onChange: (week: Week) => void;
  disabled?: boolean;
}

/** The week's opening hours: a stack of day cards at 360px, one row per day from `md`. */
export function WeekGrid({ week, onChange, disabled = false }: WeekGridProps) {
  const t = useT();
  const [copyFrom, setCopyFrom] = useState<number | null>(null);
  return (
    <>
      <ul className="space-y-3 md:space-y-0 md:divide-y md:divide-line/70 md:rounded-2xl md:border md:border-line/70 md:bg-surface">
        {DAYS.map(({ day, name: dayKey }) => {
          const name = t(dayKey);
          const intervals = week[day] ?? [];
          return (
            <li
              key={day}
              aria-label={name}
              className="rounded-2xl border border-line/70 bg-surface p-3 md:grid md:grid-cols-[7rem_1fr_auto] md:items-start md:gap-4 md:rounded-none md:border-0"
            >
              <h3 className="text-sm font-bold md:pt-3">{name}</h3>
              <div className="mt-2 space-y-2 md:mt-0">
                {intervals.length === 0 && (
                  <p className="py-2.5 text-sm text-muted">{t('Closed')}</p>
                )}
                {intervals.map((interval, index) => (
                  <div key={index} className="flex flex-wrap items-center gap-2">
                    <TimeSelect
                      label={t('{day} opens', { day: name })}
                      value={interval.opensAt}
                      disabled={disabled}
                      onChange={(opensAt) => onChange(editInterval(week, day, index, { opensAt }))}
                    />
                    <span className="text-muted" aria-hidden>
                      {t('to')}
                    </span>
                    <TimeSelect
                      label={t('{day} closes', { day: name })}
                      value={interval.closesAt}
                      disabled={disabled}
                      onChange={(closesAt) =>
                        onChange(editInterval(week, day, index, { closesAt }))
                      }
                    />
                    <IconButton
                      label={t('Remove {day} interval {n}', { day: name, n: index + 1 })}
                      icon={<X className="h-4 w-4" aria-hidden />}
                      disabled={disabled}
                      onClick={() => onChange(removeInterval(week, day, index))}
                    />
                  </div>
                ))}
                {intervals.length > 0 && (
                  <p className="text-xs text-muted">
                    {t('A closing time before the opening runs past midnight.')}
                  </p>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-2 md:mt-0">
                <Button
                  wrap
                  variant="tint"
                  iconLeft={<Plus className="h-4 w-4" aria-hidden />}
                  disabled={
                    disabled ||
                    intervals.length >= MAX_INTERVALS_PER_DAY ||
                    !canAddInterval(intervals)
                  }
                  // The visible label comes first, so a voice command of what is on screen matches (WCAG 2.5.3).
                  aria-label={t('Add time slot, {day}', { day: name })}
                  onClick={() => onChange(addInterval(week, day))}
                >
                  {t('Add time slot')}
                </Button>
                <div className="grow">
                  <Button
                    variant="ghost"
                    // Its own line when the row is too narrow (large text), where its label may wrap.
                    fullWidth
                    iconLeft={<Copy className="h-4 w-4" aria-hidden />}
                    disabled={disabled}
                    aria-label={t('Copy this time to other days, {day}', { day: name })}
                    onClick={() => setCopyFrom(day)}
                  >
                    {t('Copy this time to other days')}
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {copyFrom !== null && (
        <CopyDaysSheet
          from={copyFrom}
          onClose={() => setCopyFrom(null)}
          onCopy={(days) => {
            onChange(copyDayTo(week, copyFrom, days));
            setCopyFrom(null);
          }}
        />
      )}
    </>
  );
}
