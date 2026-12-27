import { CalendarClock } from 'lucide-react';
import { PickupWindow } from '../../components/PickupWindow';
import { TimeText } from '../../components/TimeText';
import { cn } from '../../lib/cn';
import { useT } from '../../lib/i18n';
import type { MenuItem, PreorderRun } from '../../types/api';
import { cardRun } from './preorderRules';

/**
 * A pre-order item's chip ("Pre-order · 25 Dec, 7:30 PM", its soonest pickup) and line ("Order by 25 Dec, 5:00 PM ·
 * pickup 7:30 PM–8:30 PM", or "Orders open Tue, 9:00 AM") on its menu card and sheet (P7-B.5). Nothing for an
 * ordinary item.
 */
export function PreorderNote({
  item,
  className,
}: {
  item: Pick<MenuItem, 'preorder'>;
  className?: string;
}) {
  const run = cardRun(item);
  if (!run) return null;
  return (
    <div className={cn('flex flex-col items-start gap-1', className)}>
      <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-2xs font-bold leading-4 text-brand-700">
        <CalendarClock className="h-3 w-3" strokeWidth={2.5} aria-hidden />
        <PreorderChipText run={run} />
      </span>
      <PreorderWhen run={run} className="text-caption text-muted" />
    </div>
  );
}

function PreorderChipText({ run }: { run: PreorderRun }) {
  const t = useT();
  return (
    <span>
      {t('Pre-order')} ·{' '}
      <span className="whitespace-nowrap">
        <TimeText iso={run.pickupFrom} withDay />
      </span>
    </span>
  );
}

/** When a run takes orders and when it is collected: the card's line, and each choice in the sheet's pickup picker. */
export function PreorderWhen({ run, className }: { run: PreorderRun; className?: string }) {
  const t = useT();
  if (run.state === 'UPCOMING')
    return (
      <p className={className}>
        {t('Orders open')} <TimeText iso={run.opensAt} withDay />
      </p>
    );
  return (
    <p className={className}>
      {t('Order by')} <TimeText iso={run.cutoffAt} withDay /> · {t('pickup')}{' '}
      <PickupWindow from={run.pickupFrom} until={run.pickupUntil} />
    </p>
  );
}
