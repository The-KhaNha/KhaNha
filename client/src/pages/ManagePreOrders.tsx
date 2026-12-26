import { useState } from 'react';
import { CalendarPlus, Info } from 'lucide-react';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { Skeleton } from '../components/Skeleton';
import { TimeText } from '../components/TimeText';
import { PreOrderForm } from '../features/manage/PreOrderForm';
import { PRE_ORDER_LIMITS } from '../features/manage/preOrderRules';
import { useModifierGroups } from '../features/manage/useModifierGroups';
import { useStoreFeatures } from '../features/stores/useStores';
import { useT } from '../lib/i18n';
import { useResource } from '../lib/useResource';
import { fetchManagedMenu } from '../services/manageMenu';
import { fetchOrderWindows } from '../services/preOrders';
import type { OrderWindow, StoreSummary } from '../types/api';

/** The next run still to come that has not been skipped, for the list's one line. */
const nextRun = (w: OrderWindow) =>
  w.runs.find((r) => !r.skipped && new Date(r.pickupUntil).getTime() > Date.now()) ?? null;

/**
 * `/manage/:storeSlug/pre-orders` (`preorders.manage`: OWNER and MANAGER): the store's pre-orders and the form that sets
 * one up. The tab shows whatever the flag says; the note tells the manager when customers cannot order these yet.
 */
export function ManagePreOrdersTab({ store }: { store: Pick<StoreSummary, 'id' | 'slug'> }) {
  const t = useT();
  // Per café, as the server decides it: the site-wide config reads a flag limited to some cafés as off.
  const { features, failed, retry } = useStoreFeatures(store.id);
  // Not persisted: a manager's own list, and a stale copy must never be what they edit.
  const windows = useResource(() => fetchOrderWindows(store.id), {
    key: `manage:preorders:${store.id}`,
  });
  const menu = useResource(() => fetchManagedMenu(store.id), { key: `manage:menu:${store.id}` });
  const modifiers = useModifierGroups(store);
  const [open, setOpen] = useState<{ id: string | null } | null>(null);

  const { data, error, reload } = windows;
  if (error && !data)
    return (
      <ErrorState
        compact
        title={t('Unable to load the pre-orders.')}
        message={error.message}
        onRetry={reload}
        unreachable={error.isUnreachable}
      />
    );
  if (!data || !menu.data)
    return menu.error && !menu.data ? (
      <ErrorState
        compact
        title={t('Unable to load the menu.')}
        message={menu.error.message}
        onRetry={menu.reload}
        unreachable={menu.error.isUnreachable}
      />
    ) : (
      <div className="space-y-3 pt-4" aria-busy aria-label={t('Loading the pre-orders')}>
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    );

  const groupsById = new Map((modifiers.groups ?? []).map((g) => [g.id, g]));
  const groupsOf = (itemId: string) =>
    (modifiers.itemGroupIds[itemId] ?? []).flatMap((id) => groupsById.get(id) ?? []);

  const refreshError = error && (
    <ErrorState
      compact
      className="mb-3"
      title={t('Showing the saved pre-orders')}
      message={t("We couldn't refresh them just now.")}
      retryLabel={t('Retry')}
      onRetry={reload}
      unreachable={error.isUnreachable}
    />
  );

  if (open) {
    // The form reads each item's option groups: opening it before they arrive would hide required choices.
    if (!modifiers.groups)
      return modifiers.error ? (
        <ErrorState
          compact
          title={t('Unable to load the item options.')}
          message={modifiers.error.message}
          onRetry={modifiers.retry}
          unreachable={modifiers.error.isUnreachable}
        />
      ) : (
        <div className="space-y-3 pt-4" aria-busy aria-label={t('Loading the item options')}>
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      );
    const saved = open.id ? (data.find((w) => w.id === open.id) ?? null) : null;
    return (
      <>
        {refreshError}
        <PreOrderForm
          // A new key per pre-order: the form starts from it, and never carries another's edits.
          key={open.id ?? 'new'}
          storeId={store.id}
          window={saved}
          menu={menu.data}
          groupsOf={groupsOf}
          onCancel={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            reload();
          }}
          onRunChanged={reload}
        />
      </>
    );
  }

  return (
    <div className="pt-4">
      {/* A flag hidden from clients is left out of the answer: absent is unknown, not off. */}
      {features && features.order_windows !== true && (
        <p className="mb-3 flex gap-2 rounded-xl bg-surface-2 p-3 text-sm text-muted">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {features.order_windows === false
            ? t('Pre-orders are not switched on yet: customers cannot order these yet.')
            : t('This page cannot tell whether customers can order pre-orders.')}
        </p>
      )}
      {failed && (
        <ErrorState
          compact
          className="mb-3"
          title={t('Unable to check whether customers can order pre-orders.')}
          message={failed.message}
          onRetry={retry}
          unreachable={failed.isUnreachable}
        />
      )}
      {refreshError}
      <Button
        fullWidth
        disabled={data.length >= PRE_ORDER_LIMITS.perStore}
        onClick={() => setOpen({ id: null })}
      >
        {t('New pre-order')}
      </Button>
      {data.length >= PRE_ORDER_LIMITS.perStore && (
        <p className="mt-2 text-caption text-muted">
          {t('A store can have at most {max} pre-orders. Delete one first.', {
            max: PRE_ORDER_LIMITS.perStore,
          })}
        </p>
      )}
      {data.length === 0 ? (
        <EmptyState
          className="py-8"
          icon={CalendarPlus}
          title={t('No pre-orders yet')}
          description={t(
            'Sell chosen items ahead of a set pickup time, once or every week, cooked as one batch.',
          )}
        />
      ) : (
        <ul className="mt-3 space-y-2">
          {data.map((w) => {
            const next = nextRun(w);
            return (
              <li key={w.id}>
                <Card padding="sm">
                  <p className="wrap-anywhere font-semibold">{w.name}</p>
                  <p className="text-caption text-muted">
                    {next ? (
                      <>
                        {t('Next pickup')} <TimeText iso={next.pickupFrom} withDay />
                      </>
                    ) : (
                      t('No pickup coming up')
                    )}
                    {' · '}
                    {t('{count} orders', { count: w.runs.reduce((n, r) => n + r.orderCount, 0) })}
                  </p>
                  <Button
                    variant="secondary"
                    wrap
                    className="mt-2"
                    aria-label={t('Open {name}', { name: w.name })}
                    onClick={() => setOpen({ id: w.id })}
                  >
                    {t('Change')}
                  </Button>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
