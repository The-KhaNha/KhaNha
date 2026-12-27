import { ClipboardList, Eye, UtensilsCrossed } from 'lucide-react';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Pill } from '../../components/Pill';
import { Price } from '../../components/Price';
import { Skeleton } from '../../components/Skeleton';
import { StatusBadge } from '../../components/StatusBadge';
import { TimeText } from '../../components/TimeText';
import { useResource } from '../../lib/useResource';
import { fetchStoreView } from '../../services/admin';
import type { AdminViewOrder, ManagedMenuItem } from '../../types/api';
import { isTerminal } from '../orders/orderStatus';
import { useMfaRecheck } from './adminGate';
import { storeStatus } from './adminStatus';

/**
 * `/admin/stores/:storeId` (P7.4, D8): a store's menu and board as an admin sees them for support. Read-only: no order
 * moves from here and no customer number is shown (the API sends none). Each open is recorded in the audit log, so it
 * loads once and never polls.
 */
export function StoreView({ storeId }: { storeId: string }) {
  const { data, isLoading, error, reload } = useResource(() => fetchStoreView(storeId), {
    key: `admin:store-view:${storeId}`,
  });
  useMfaRecheck(error);

  if (error?.code === 'MFA_REQUIRED') return null;
  if (isLoading)
    return (
      <div aria-busy aria-label="Loading the store" className="space-y-3">
        <Skeleton className="h-20 w-full rounded-card" />
        <Skeleton className="h-40 w-full rounded-card" />
      </div>
    );
  if (error || !data)
    return (
      <ErrorState
        compact
        unreachable={error?.isUnreachable}
        title="The store didn't load"
        message={error?.message}
        code={error?.code}
        onRetry={reload}
      />
    );

  const { label, tone } = storeStatus(data.store.status);
  const open = data.board.filter((order) => !isTerminal(order.status));
  const finished = data.board.filter((order) => isTerminal(order.status));
  return (
    <div className="space-y-5">
      <header className="space-y-2 wrap-anywhere">
        <h2 className="text-title font-extrabold">
          {data.store.name} <span className="text-muted">· {data.brand.name}</span>
        </h2>
        <Pill tone={tone}>{label}</Pill>
        <p className="flex items-start gap-2 text-sm text-muted">
          <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Read-only support view. Each open is recorded in the audit log with your name.
        </p>
      </header>

      <section aria-labelledby="view-board" className="space-y-3">
        <h3 id="view-board" className="font-bold">
          Board
        </h3>
        {data.board.length === 0 ? (
          <EmptyState icon={ClipboardList} tone="neutral" title="No orders on the board" />
        ) : (
          <>
            <OrderList title="Open" orders={open} />
            <OrderList title="Finished" orders={finished} />
          </>
        )}
      </section>

      <section aria-labelledby="view-menu" className="space-y-3">
        <h3 id="view-menu" className="font-bold">
          Menu
        </h3>
        {data.menu.length === 0 ? (
          <EmptyState icon={UtensilsCrossed} tone="neutral" title="No items on the menu" />
        ) : (
          <Card padding="lg">
            <ul className="divide-y divide-line/70">
              {data.menu.map((item) => (
                <MenuRow key={item.id} item={item} />
              ))}
            </ul>
          </Card>
        )}
      </section>
    </div>
  );
}

function OrderList({ title, orders }: { title: string; orders: AdminViewOrder[] }) {
  if (orders.length === 0) return null;
  return (
    <section aria-label={title} className="space-y-2">
      <h4 className="text-caption font-bold uppercase tracking-wide text-muted">
        {title} · {orders.length}
      </h4>
      <ul className="space-y-2">
        {orders.map((order) => (
          <li key={order.id}>
            <Card padding="md" className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold tabular-nums">
                  #{order.orderNumber}
                  {order.pickup && ` · ${order.pickup.token}`}
                </span>
                <StatusBadge status={order.status} />
              </div>
              <p className="text-sm wrap-anywhere">{order.customerName}</p>
              <p className="text-sm text-muted wrap-anywhere">
                {order.items.map((line) => `${line.quantity} × ${line.name}`).join(', ')}
              </p>
              <p className="flex items-center justify-between text-sm text-muted">
                <TimeText iso={order.createdAt} withDay />
                <Price value={order.total} className="font-semibold text-ink" />
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MenuRow({ item }: { item: ManagedMenuItem }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2">
      <span className="min-w-0 wrap-anywhere">
        {item.name} <span className="text-sm text-muted">· {item.category}</span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {!item.isAvailable && <Pill tone="neutral">Off</Pill>}
        <Price value={item.price} />
      </span>
    </li>
  );
}
