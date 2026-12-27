import { useEffect, useMemo } from 'react';
import { ReceiptText } from 'lucide-react';
import type { Order } from '../types/api';
import { ButtonLink } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { MemoOrderCard, OrderCardSkeleton } from '../components/OrderCard';
import { Skeleton } from '../components/Skeleton';
import { ReplaceCartSheet } from '../features/cart/ReplaceCartSheet';
import { selectMenuHref, useCartStore } from '../features/cart/cartStore';
import { useReorder } from '../features/cart/useReorder';
import { isActive } from '../features/orders/orderStatus';
import { orderPage } from '../pageChunks';
import { useOrders } from '../features/orders/useOrders';

function newestFirst(a: Order, b: Order): number {
  return Date.parse(b.createdAt) - Date.parse(a.createdAt);
}

export function OrdersPage() {
  const { orders, isLoading, error, retry } = useOrders();
  const { reorder, reorderingId, replace } = useReorder();
  const menuHref = useCartStore(selectMenuHref);
  // The next tap here is usually into an order: its page is a lazy chunk, so start it now (pageChunks.ts).
  useEffect(() => void orderPage.prefetch(), []);

  const { active, preorders, past } = useMemo(() => {
    const sorted = [...(orders ?? [])].sort(newestFirst);
    const live = sorted.filter((o) => isActive(o.status));
    return {
      active: live.filter((o) => !o.preorder),
      // Pre-orders still to collect (P7-B.5), by the pickup they are for: the soonest first.
      preorders: live
        .filter((o) => o.preorder)
        .sort((a, b) => (a.preorder?.pickupFrom ?? '').localeCompare(b.preorder?.pickupFrom ?? '')),
      past: sorted.filter((o) => !isActive(o.status)),
    };
  }, [orders]);

  if (isLoading) {
    return (
      <div className="space-y-3 pt-4" aria-busy aria-label="Loading orders">
        <Skeleton className="mb-3 h-3 w-24" round />
        {Array.from({ length: 3 }, (_, i) => (
          <OrderCardSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (error && !orders) {
    return (
      <ErrorState
        title="Unable to load your orders."
        message={error.message}
        onRetry={retry}
        unreachable={error.isUnreachable}
        code={error.code}
      />
    );
  }

  if (!orders || orders.length === 0) {
    return (
      <EmptyState
        icon={ReceiptText}
        title="No orders yet."
        description="Your next quick pickup is just a few taps away."
        action={
          <ButtonLink to={menuHref} size="lg">
            Browse Menu
          </ButtonLink>
        }
      />
    );
  }

  return (
    <div className="pt-4">
      {active.length > 0 && (
        <OrderGroup
          title="In progress"
          orders={active}
          onReorder={reorder}
          reorderingId={reorderingId}
        />
      )}
      {preorders.length > 0 && (
        <OrderGroup
          title="Pre-orders"
          orders={preorders}
          onReorder={reorder}
          reorderingId={reorderingId}
          className={active.length > 0 ? 'mt-7' : undefined}
        />
      )}
      {past.length > 0 && (
        <OrderGroup
          title="Past orders"
          orders={past}
          onReorder={reorder}
          reorderingId={reorderingId}
          className={active.length + preorders.length > 0 ? 'mt-7' : undefined}
        />
      )}
      {replace && <ReplaceCartSheet {...replace} />}
    </div>
  );
}

interface OrderGroupProps {
  title: string;
  orders: Order[];
  onReorder: (order: Order) => void;
  reorderingId: string | null;
  className?: string;
}

function OrderGroup({ title, orders, onReorder, reorderingId, className }: OrderGroupProps) {
  return (
    <section className={className} aria-label={title}>
      <h2 className="eyebrow mb-3 text-muted">{title}</h2>
      <div className="space-y-3">
        {orders.map((order) => (
          <MemoOrderCard
            key={order.id}
            order={order}
            onReorder={(o) => void onReorder(o)}
            reordering={reorderingId === order.id}
          />
        ))}
      </div>
    </section>
  );
}
