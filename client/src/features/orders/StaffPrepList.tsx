import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer } from 'lucide-react';
import type { PrepList, StoreRun } from '../../types/api';
import { fetchPrepList } from '../../services/preOrders';
import { useResource } from '../../lib/useResource';
import { useT } from '../../lib/i18n';
import { Button } from '../../components/Button';
import { ErrorState } from '../../components/ErrorState';
import { Skeleton } from '../../components/Skeleton';
import { PickupWindow } from '../../components/PickupWindow';

/** What to cook for a run, with a Print button: the paper holds the list alone (index.css `data-print-only`). */
export function StaffPrepList({ storeId, run }: { storeId: string; run: StoreRun }) {
  const t = useT();
  const fetcher = useCallback(() => fetchPrepList(storeId, run.id), [storeId, run.id]);
  // Totals change only with the set of orders (a cancellation), never with their status: no polling.
  const { data, error, reload } = useResource(fetcher, {
    key: `prep-list:${run.id}:${run.orders.total}`,
  });
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    if (!printing) return;
    // Android's print returns at once, so the sheet stays until the browser says it is done.
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    window.print();
    return () => window.removeEventListener('afterprint', done);
  }, [printing]);

  if (!data) {
    return error ? (
      <ErrorState
        compact
        title={t('Unable to load the prep list.')}
        message={error.message}
        onRetry={reload}
        retryLabel={t('Retry')}
        unreachable={error.isUnreachable}
      />
    ) : (
      <div aria-busy aria-label={t('Loading the prep list')} className="space-y-2">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-5 w-1/2" />
      </div>
    );
  }

  if (data.items.length === 0)
    return <p className="text-sm text-muted">{t('Nothing to cook for this run.')}</p>;

  return (
    <>
      <PrepItems items={data.items} />
      <Button
        variant="secondary"
        wrap
        className="mt-3"
        iconLeft={<Printer className="h-4 w-4" aria-hidden />}
        onClick={() => setPrinting(true)}
      >
        {t('Print prep list')}
      </Button>
      {printing &&
        createPortal(
          <div data-print-only className="hidden p-4 text-ink print:block">
            <h1 className="text-title font-extrabold">{run.name}</h1>
            {/* A run that repeats every week prints the same name: the pickup tells this week's sheet apart. */}
            <p className="mb-3 text-body">
              {t('Pickup')} <PickupWindow from={run.pickupFrom} until={run.pickupUntil} />
            </p>
            <PrepItems items={data.items} />
          </div>,
          document.body,
        )}
    </>
  );
}

function PrepItems({ items }: { items: PrepList['items'] }) {
  const t = useT();
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.menuItemId} className="wrap-anywhere break-inside-avoid">
          <p className="text-body font-bold">
            <span className="tabular-nums">{item.quantity} × </span>
            {item.name}
          </p>
          {(item.options.length > 0 || item.notes.length > 0) && (
            <ul className="pl-6 text-sm text-muted">
              {item.options.map((o) => (
                <li key={`${o.group}:${o.name}`}>
                  {o.quantity} × {o.group}: {o.name}
                </li>
              ))}
              {item.noteGroups
                ? item.noteGroups.map((g) => (
                    <li key={g.note}>
                      {g.quantity} × “{g.note}” ·{' '}
                      {t('Tokens: {tokens}', { tokens: g.tokens.join(', ') })}
                    </li>
                  ))
                : item.notes.map((note, n) => <li key={n}>“{note}”</li>)}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
