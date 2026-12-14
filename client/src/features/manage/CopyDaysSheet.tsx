import { useId, useState } from 'react';
import { Button } from '../../components/Button';
import { Sheet } from '../../components/Sheet';
import { useT } from '../../lib/i18n';
import { DAYS } from './hoursRules';

/** Which other days get a copy of `fromName`'s hours: every one ticked to start with. */
export function CopyDaysSheet({
  from,
  onCopy,
  onClose,
}: {
  from: number;
  onCopy: (days: number[]) => void;
  onClose: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const others = DAYS.filter((d) => d.day !== from);
  const [ticked, setTicked] = useState(() => new Set<number>(others.map((d) => d.day)));
  const toggle = (day: number) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(day)) next.add(day);
      return next;
    });
  const name = DAYS.find((d) => d.day === from)?.name ?? '';

  return (
    <Sheet labelledBy={titleId} onClose={onClose}>
      <h2 id={titleId} className="text-lg font-extrabold">
        {t("Copy {day}'s hours to", { day: t(name) })}
      </h2>
      <ul className="mt-2">
        {others.map(({ day, name: dayName }) => (
          <li key={day}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-body font-semibold">
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 accent-brand-500"
                checked={ticked.has(day)}
                onChange={() => toggle(day)}
              />
              {t(dayName)}
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex gap-2">
        <Button
          data-autofocus
          disabled={ticked.size === 0}
          onClick={() => onCopy(DAYS.filter((d) => ticked.has(d.day)).map((d) => d.day))}
        >
          {t('Copy')}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          {t('Cancel')}
        </Button>
      </div>
    </Sheet>
  );
}
