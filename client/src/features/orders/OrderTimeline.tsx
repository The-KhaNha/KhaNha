import type { OrderTimelineEntry } from '../../types/api';
import { TimeText } from '../../components/TimeText';
import { useT, type Translate } from '../../lib/i18n';
import { TIMELINE_LABEL } from './orderStatus';

interface OrderTimelineProps {
  entries: OrderTimelineEntry[];
  /** Whose words: the board names a member or "customer"; the customer's page says "you" or "the café". */
  audience: 'staff' | 'customer';
}

const CUSTOMER_BY: Record<string, string> = { you: 'you', store: 'the café' };

/** Who did it, or null for the system (nothing worth saying). The server sends `by` per audience (PR 11). */
function byText(by: string, audience: OrderTimelineProps['audience'], t: Translate): string | null {
  if (by === 'system') return null;
  if (audience === 'customer') return CUSTOMER_BY[by] ?? null;
  // The server's fixed word for the customer; any other value is a member's name, left as entered.
  return by === 'customer' ? t('customer') : by;
}

/** An order's history, oldest first: what happened, when, and by whom. */
export function OrderTimeline({ entries, audience }: OrderTimelineProps) {
  const t = useT();
  return (
    <ol className="space-y-2.5">
      {entries.map((entry, i) => {
        const by = byText(entry.by, audience, t);
        // A type this build does not know yet (a newer server) shows as the server sent it: nothing to translate.
        const label = TIMELINE_LABEL[entry.type];
        return (
          <li key={`${entry.type}-${i}`} className="flex items-baseline gap-3 text-body">
            <span aria-hidden className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-500" />
            <span className="min-w-0 flex-1 wrap-anywhere">
              <span className="font-semibold">{label ? t(label) : entry.type}</span>
              {by && <span className="text-muted"> · {by}</span>}
            </span>
            <TimeText iso={entry.at} className="shrink-0 text-caption text-muted" />
          </li>
        );
      })}
    </ol>
  );
}
