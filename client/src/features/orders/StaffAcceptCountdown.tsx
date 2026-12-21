import { Timer } from 'lucide-react';
import { useCountdown } from '../../lib/useCountdown';
import { useT } from '../../lib/i18n';
import { formatCountdown } from './pickupRules';

/** The time the store has left to answer; stops at 0:00 (the next poll moves the card: the server rejects it on time). */
export function StaffAcceptCountdown({ deadline }: { deadline?: string | null }) {
  const t = useT();
  const left = useCountdown(deadline);
  if (left === null) return null;
  return (
    <p
      className="mt-2 flex items-center gap-1.5 text-sm font-bold tabular-nums text-brand-700"
      role="timer"
    >
      <Timer className="h-4 w-4" aria-hidden />
      {t('Answer within {time}', { time: formatCountdown(left) })}
    </p>
  );
}
