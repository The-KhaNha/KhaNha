import { formatDayTime, formatTime } from '../lib/format';
import { cn } from '../lib/cn';
import { useT } from '../lib/i18n';

interface TimeTextProps {
  iso: string;
  /** Include "Today," / "Yesterday," / "19 Sep," prefix. */
  withDay?: boolean;
  className?: string;
}

export function TimeText({ iso, withDay = false, className }: TimeTextProps) {
  const t = useT();
  return (
    <time dateTime={iso} className={cn('tabular-nums', className)}>
      {withDay ? formatDayTime(iso, undefined, t) : formatTime(iso)}
    </time>
  );
}
