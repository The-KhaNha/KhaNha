import { memo } from 'react';
import { orderLineOptions } from '../features/menu/modifierRules';
import { RotateCcw } from 'lucide-react';
import type { Order } from '../types/api';
import { isTerminal } from '../features/orders/orderStatus';
import { useT } from '../lib/i18n';
import { orderNumberRef, orderTitle } from '../features/orders/pickupRules';
import { Button, ButtonLink } from './Button';
import { Card } from './Card';
import { FoodPhoto } from './FoodPhoto';
import { Price } from './Price';
import { Skeleton } from './Skeleton';
import { StatusBadge } from './StatusBadge';
import { TimeText } from './TimeText';

interface OrderCardProps {
  order: Order;
  onReorder?: (order: Order) => void;
  reordering?: boolean;
}

const MAX_THUMBS = 3;

export function summarizeItems(order: Order): string {
  return order.items
    .map((item) => {
      const options = orderLineOptions(item);
      return `${item.quantity} × ${item.name}${options ? ` (${options})` : ''}`;
    })
    .join(', ');
}

export function OrderCard({ order, onReorder, reordering = false }: OrderCardProps) {
  const t = useT();
  const finished = isTerminal(order.status);
  const thumbs = order.items.slice(0, MAX_THUMBS);
  const overflow = order.items.length - thumbs.length;

  return (
    <Card as="article" className="animate-fade-up">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lead font-bold tabular-nums">{orderTitle(order)}</h3>
          <p className="mt-0.5 text-caption text-muted">
            {order.store.name}
            {orderNumberRef(order) && ` · ${orderNumberRef(order)}`} ·{' '}
            {/* A pre-order is sorted and collected by its pickup, so that is the time it names (P7-B.5). */}
            {order.preorder ? (
              <>
                {order.preorder.name} · {t('Pickup')}{' '}
                <TimeText iso={order.preorder.pickupFrom} withDay timeZone={order.store.timezone} />
              </>
            ) : (
              <TimeText iso={order.createdAt} withDay />
            )}
          </p>
        </div>
        <StatusBadge status={order.status} />
      </div>

      <div className="mt-3 flex items-center gap-3">
        <div className="flex shrink-0 -space-x-2" aria-hidden>
          {thumbs.map((item) => (
            <FoodPhoto
              key={item.id}
              // Older orders may predate item photos on the API; FoodPhoto shows its cream placeholder for them.
              src={item.imageUrl ?? null}
              className="h-10 w-10 rounded-full ring-2 ring-surface"
            />
          ))}
          {overflow > 0 && (
            <span className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 text-xs font-bold tabular-nums text-muted ring-2 ring-surface">
              +{overflow}
            </span>
          )}
        </div>
        <p className="min-w-0 line-clamp-2 wrap-anywhere text-sm leading-snug text-muted">
          {summarizeItems(order)}
        </p>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line/70 pt-4">
        <Price value={order.total} className="text-lg font-extrabold" />
        <div className="flex flex-wrap items-center gap-2">
          {finished && onReorder && (
            <Button
              variant="tint"
              wrap
              onClick={() => onReorder(order)}
              loading={reordering}
              iconLeft={<RotateCcw className="h-4 w-4" aria-hidden />}
              className="rounded-full"
            >
              Order Again
            </Button>
          )}
          <ButtonLink to={`/orders/${order.id}`} variant="secondary" wrap>
            View Order
          </ButtonLink>
        </div>
      </div>
    </Card>
  );
}

/**
 * The order history's card: re-renders only when what it shows changed. A poll that finds any change parses the whole
 * list into new objects, and re-rendering a 200-order history on each one froze a cheap phone ~400 ms (the 2026-12-04
 * audit, D1). `updatedAt` moves with every change to the order row; the names of the store and of a pre-order's window,
 * on other rows, are compared on their own. `onReorder` is left out: the history passes a new arrow each render, and
 * useReorder's handler reads the cart when called, so an earlier one does the same.
 */
export const MemoOrderCard = memo(
  OrderCard,
  (a, b) =>
    a.order.id === b.order.id &&
    a.order.status === b.order.status &&
    a.order.updatedAt === b.order.updatedAt &&
    // The store's name is on another row: a rename does not move the order's updatedAt.
    a.order.store.name === b.order.store.name &&
    // So is a pre-order's pickup window name.
    a.order.preorder?.name === b.order.preorder?.name &&
    a.reordering === b.reordering,
);

export function OrderCardSkeleton() {
  return (
    <Card>
      <div className="flex items-start justify-between">
        <div>
          <Skeleton className="h-5 w-28" />
          <Skeleton className="mt-2 h-3 w-40" />
        </div>
        <Skeleton className="h-6 w-20" round />
      </div>
      <div className="mt-3 flex items-center gap-3">
        <div className="flex -space-x-2">
          <Skeleton className="h-10 w-10 ring-2 ring-surface" round />
          <Skeleton className="h-10 w-10 ring-2 ring-surface" round />
        </div>
        <Skeleton className="h-3.5 w-3/5" />
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-line/70 pt-4">
        <Skeleton className="h-6 w-16" />
        <Skeleton className="h-11 w-28 rounded-control" />
      </div>
    </Card>
  );
}
