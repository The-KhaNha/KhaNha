import { lazy, Suspense, useEffect, type ComponentProps, type ComponentType } from 'react';
import type QrCodeType from '../../components/QrCode';
import type { Order } from '../../types/api';
import { Skeleton } from '../../components/Skeleton';
import { useWakeLock } from '../../lib/useWakeLock';
import { codeInPairs } from './pickupRules';

// The QR encoder is the only dependency of the card, and only a READY order needs it: its own chunk, never the first load.
const loadQrCode = () => import('../../components/QrCode');
// A chunk that fails on a flaky network leaves out the QR only: the token and the six digits still show, and the
// counter can take those. Without the catch, the failed import would take the whole order page down.
const QrCode = lazy<ComponentType<ComponentProps<typeof QrCodeType>>>(() =>
  loadQrCode().catch(() => ({ default: () => null })),
);

interface PickupCardProps {
  order: Pick<Order, 'pickup' | 'status'>;
}

/**
 * What the customer holds up at the counter (READY, or EXPIRED while the order can still be collected): the pickup
 * token, the QR and the six digits, black on white at any colour scheme (scanners need it, and the glare of a phone in
 * a bright café washes out anything softer). The screen stays on while it is open. Renders nothing without a code:
 * before READY the order page shows the token alone, in its hero.
 */
export function PickupCard({ order }: PickupCardProps) {
  const pickup = order.pickup;
  const code = pickup?.code ?? null;
  useWakeLock(code !== null);
  // Fetched while the order is being made, so the QR is not a second wait once it is READY.
  useEffect(() => {
    if (order.status === 'PREPARING') loadQrCode().catch(() => {});
  }, [order.status]);
  if (!pickup || code === null) return null;

  return (
    <section
      aria-label="Pickup code"
      className="@container rounded-card bg-qr-quiet p-5 text-center text-on-gold"
    >
      <p className="eyebrow">Your pickup number</p>
      <p className="mt-1 text-order-number font-extrabold tabular-nums tracking-tight wrap-anywhere">
        {pickup.token}
      </p>
      {pickup.qrPayload && (
        <Suspense fallback={<Skeleton className="mx-auto mt-4 aspect-square w-full max-w-64" />}>
          <QrCode
            value={pickup.qrPayload}
            label="QR code for the counter to scan"
            className="mx-auto mt-4 w-full max-w-64"
          />
        </Suspense>
      )}
      <p className="mt-4 text-caption font-semibold">Or read out this code</p>
      <p
        aria-label={`Code ${code.split('').join(' ')}`}
        className="mt-1 text-title font-extrabold tabular-nums tracking-widest"
      >
        {codeInPairs(code)}
      </p>
    </section>
  );
}
