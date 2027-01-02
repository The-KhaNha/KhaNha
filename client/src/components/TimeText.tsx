import { formatDayTime, formatTime } from '../lib/format';
import { cn } from '../lib/cn';
import { useT } from '../lib/i18n';
import { useStoreZone } from '../lib/storeTimeZone';

interface TimeTextProps {
  iso: string;
  /** Include "Today," / "Yesterday," / "19 Sep," prefix. */
  withDay?: boolean;
  className?: string;
  /** The zone to show the time in; defaults to the surrounding store's (`StoreTimeZoneProvider`), else the device's. */
  timeZone?: string;
}

export function TimeText({ iso, withDay = false, className, timeZone }: TimeTextProps) {
  const t = useT();
  const storeZone = useStoreZone();
  const zone = timeZone ?? storeZone;
  return (
    <time dateTime={iso} className={cn('tabular-nums', className)}>
      {withDay ? formatDayTime(iso, undefined, t, zone) : formatTime(iso, zone)}
    </time>
  );
}
