import { PackageCheck, PartyPopper, RotateCcw } from 'lucide-react';
import type { Order } from '../../types/api';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { StatusBadge } from '../../components/StatusBadge';
import { cn } from '../../lib/cn';
import { useCountdown } from '../../lib/useCountdown';
import { statusMeta } from './orderStatus';
import {
  awaitingCopy,
  collectByLine,
  customerCopyFor,
  describeRefund,
  orderNumberRef,
  orderTitle,
  pickupHeadline,
} from './pickupRules';
import { APP_TITLE } from '../../config/app';

interface OrderHeroProps {
  order: Order;
  /** Scale in: for a status a poll brought, never for the one the page opened on (it is the page's largest paint). */
  entrance?: boolean;
  onReorder: () => void;
  reordering: boolean;
}

/**
 * The top of the tracking page: changes character with the order's status.
 * Re-key it on `order.status` so each state plays its entrance once.
 */
export function OrderHero({ order, entrance = false, onReorder, reordering }: OrderHeroProps) {
  const meta = statusMeta(order.status);
  const enter = entrance ? 'animate-scale-in' : undefined;
  const left = useCountdown(
    order.status === 'AWAITING_ACCEPTANCE' ? order.acceptanceDeadline : null,
  );

  if (order.status === 'READY') {
    return (
      <div className={cn('glow-pulse', enter)}>
        <section className="@container relative overflow-hidden rounded-card bg-success-500 p-6 text-white shadow-ready">
          <div
            aria-hidden
            className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/10"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -bottom-16 -left-6 h-44 w-44 rounded-full bg-white/10"
          />
          <div className="eyebrow relative flex items-center gap-2 text-caption text-white">
            <PackageCheck className="h-5 w-5" aria-hidden /> Ready for pickup
          </div>
          <h2 className="relative mt-3 text-number font-extrabold leading-tight">
            Your order is ready!
          </h2>
          <p className="relative mt-4 text-order-number font-extrabold tabular-nums tracking-tight wrap-anywhere animate-check-pop">
            {pickupHeadline(order)}
          </p>
          <p className="relative mt-2 text-lead font-bold text-white">
            {order.store.name}
            {orderNumberRef(order) && ` · ${orderNumberRef(order)}`}
          </p>
          <p className="relative mt-4 text-lead font-bold">Head to the pickup counter.</p>
          {collectByLine(order) && (
            <p className="relative mt-1 text-body font-bold">{collectByLine(order)}</p>
          )}
          <p className="relative mt-1 text-body font-semibold text-white">
            {order.pickup?.code
              ? 'Show the code below, or tell them this number.'
              : 'Tell the staff this number.'}
          </p>
        </section>
      </div>
    );
  }

  if (order.status === 'COLLECTED') {
    return (
      <Card as="section" padding="lg" className={enter}>
        {/* Wraps at large text: the column drops under the icon instead of being squeezed beside it. */}
        <div className="flex flex-wrap items-start gap-4">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-success-50 text-success-700 animate-party-in">
            <PartyPopper className="h-7 w-7" aria-hidden />
          </span>
          <div className="min-w-0 flex-1 basis-48">
            <h2 className="text-2xl font-extrabold leading-tight wrap-break-word">
              Order collected!
            </h2>
            <p className="mt-1 text-body text-muted">{meta.customerCopy}</p>
            <p className="mt-3 text-sm font-semibold text-ink">
              Order <span className="tabular-nums">#{order.orderNumber}</span> · {order.store.name}
            </p>
            <p className="mt-1 text-sm text-muted">Thanks for using {APP_TITLE}.</p>
          </div>
        </div>
        <Button
          size="lg"
          fullWidth
          className="mt-5"
          onClick={onReorder}
          loading={reordering}
          iconLeft={<RotateCcw className="h-5 w-5" aria-hidden />}
        >
          Order Again
        </Button>
      </Card>
    );
  }

  if (order.status === 'CANCELLED') {
    return (
      <Card as="section" padding="lg" tone="cancel" className={enter}>
        {/* On a phone the badge always takes its own line: beside the heading it only just fits, so the web font arriving (a few px narrower than the fallback) would pull it up and shift the page. */}
        <div className="flex flex-col items-start gap-2 sm:flex-row sm:justify-between sm:gap-3">
          <div>
            <h2 className="text-2xl font-extrabold leading-tight tabular-nums">
              {orderTitle(order)}
            </h2>
            <p className="mt-0.5 text-sm text-muted">
              {order.store.name}
              {orderNumberRef(order) && ` · ${orderNumberRef(order)}`}
            </p>
          </div>
          <StatusBadge status={order.status} size="md" className="bg-surface" />
        </div>
        <p className="mt-4 text-body leading-relaxed text-muted">{customerCopyFor(order)}</p>
        <RefundLines order={order} />
        <Button
          variant="secondary"
          fullWidth
          className="mt-5"
          onClick={onReorder}
          loading={reordering}
          iconLeft={<RotateCcw className="h-4 w-4" aria-hidden />}
        >
          Order Again
        </Button>
      </Card>
    );
  }

  const Icon = meta.icon;
  return (
    <Card as="section" padding="lg" className={enter}>
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:justify-between sm:gap-3">
        <div>
          <h2 className="text-title font-extrabold leading-[1.15] tabular-nums">
            {orderTitle(order)}
          </h2>
          <p className="mt-0.5 text-sm text-muted">
            {order.store.name}
            {orderNumberRef(order) && ` · ${orderNumberRef(order)}`}
          </p>
        </div>
        <StatusBadge status={order.status} size="md" />
      </div>
      <div className="mt-5 flex items-center gap-3 rounded-2xl bg-surface-2 px-4 py-3">
        <span
          className={cn(
            'grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors duration-300',
            meta.fillClass,
            meta.onFillClass,
          )}
        >
          <Icon className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 wrap-break-word">
          <p className="text-body font-bold">{meta.customerTitle}</p>
          <p className="text-caption text-muted">
            {order.status === 'AWAITING_ACCEPTANCE'
              ? awaitingCopy(order.store.name, left)
              : customerCopyFor(order)}
          </p>
        </div>
      </div>
      <RefundLines order={order} />
    </Card>
  );
}

/** Each refund of the order with where it stands (a cancelled or rejected paid order); nothing for none. */
function RefundLines({ order }: { order: Order }) {
  if (order.refunds.length === 0) return null;
  return (
    <ul className="mt-3 space-y-1 text-body font-semibold">
      {/* Oldest first and only ever appended to, so the index is a stable key (two refunds can share a time). */}
      {order.refunds.map((refund, index) => (
        <li key={index}>{describeRefund(refund)}</li>
      ))}
    </ul>
  );
}
