import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Store as StoreIcon } from 'lucide-react';
import { ButtonLink, buttonClasses } from '../components/Button';
import { Card } from '../components/Card';
import { EmptyState } from '../components/EmptyState';
import type { Order, OrderStatus } from '../types/api';
import { useAuthStore } from '../features/auth/authStore';
import { PauseControl } from '../features/orders/PauseControl';
import { useStoreByRef, useStoreFeatures } from '../features/stores/useStores';
import { useConfig } from '../features/config/useConfig';
import {
  STAFF_FILTERS,
  matchesFilter,
  type StaffFilter,
  type StaffFilterKey,
} from '../features/orders/orderStatus';
import { StaffBoard } from '../features/orders/StaffBoard';
import { useMediaQuery } from '../lib/useMediaQuery';
import { StaffFilters } from '../features/orders/StaffFilters';
import { StaffHeader } from '../features/orders/StaffHeader';
import { useOrders } from '../features/orders/useOrders';
import { useOrderAlert } from '../features/orders/useOrderAlert';
import { useNow } from '../lib/useNow';
import {
  LANES_MEDIA,
  countByFilter,
  matchesSearch,
  queueOrder,
  visibleActionErrors,
  type StaffActionError,
} from '../features/orders/staffBoardRules';
import { ApiError } from '../services/api';
import { collectOrder, commandOrder, type OrderCommand } from '../services/orders';
import { StockList } from '../features/stock/StockList';
import { canSeeStock } from '../features/stock/stockRules';
import { useMyBrands } from '../features/manage/useManage';
import { ownedBranch } from '../features/manage/manageRules';
import { ErrorState } from '../components/ErrorState';
import { PushAsk } from '../features/notifications/PushAsk';

// The ticket in full opens on a tap, like the check at the counter below: not part of the board's first paint.
const OrderDetailSheet = lazy(() =>
  import('../features/orders/OrderDetailSheet').then((m) => ({ default: m.OrderDetailSheet })),
);

// The check at the counter (camera, code field) opens on a tap: not part of the board's first paint.
const VerifyPickup = lazy(() =>
  import('../features/orders/VerifyPickup').then((m) => ({ default: m.VerifyPickup })),
);

/** The 200ms --animate-card-leave plus a 20ms margin, so the card is removed just after it finishes fading. */
const LEAVE_MS = 220;

/** The board command for a target status. No entry, no move: an unknown target never falls through to a cancel. */
const COMMAND_FOR: Partial<Record<OrderStatus, OrderCommand>> = {
  PREPARING: 'start',
  READY: 'ready',
  CANCELLED: 'cancel',
};

/** The kitchen board: owns polling, filtering and status changes; the header, filters and grid are presentational. */
export function StaffDashboardPage() {
  const { storeSlug = '' } = useParams();
  const membership = useAuthStore((s) =>
    (s.user?.memberships ?? []).find((m) => m.storeSlug === storeSlug),
  );
  // A brand owner works any branch with no membership (orders.view, orders.transition, stock.update).
  const isOwner = useAuthStore((s) => (s.user?.ownedBrands ?? []).length > 0);
  // Resolved even with a membership: the server gives OWNER precedence for stock.update over a STAFF row's switch.
  const brands = useMyBrands(isOwner);
  const branch = ownedBranch(brands.data, storeSlug);
  const storeId = membership?.storeId ?? branch?.id;
  const maySeeStock = branch !== null || canSeeStock(membership);
  const { polling, features } = useConfig();
  // Store-aware: a flag limited to some stores is read for this one (the site-wide value stands in while it loads).
  const storeFeatures = useStoreFeatures(storeId, features);
  const pickupChecked = storeFeatures.pickup_qr === true;
  const [verifying, setVerifying] = useState<Order | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  // Once a minute: the tickets' "Late" and "ago" move without a timer per card.
  const minute = Math.floor(useNow(60_000).getTime() / 60_000) * 60_000;
  // Keeps polling in the Stock view: an unchanged list is a bodiless 304, and the board is current when staff switch back.
  const { orders, isLoading, error, retry, mutate, updatedAt } = useOrders({
    audience: 'staff',
    storeId,
  });
  const {
    store,
    mutate: mutateStore,
    error: storeError,
    retry: retryStore,
  } = useStoreByRef(storeSlug, polling.staffBoardMs);
  const alert = useOrderAlert(orders);
  const wide = useMediaQuery(LANES_MEDIA);
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();

  const [filterKey, setFilterKey] = useState<StaffFilterKey>('ALL');
  const [view, setView] = useState<'orders' | 'stock'>('orders');
  const stockView = view === 'stock' && maySeeStock;
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const [actionErrors, setActionErrors] = useState<Record<string, StaffActionError>>({});
  const [leavingIds, setLeavingIds] = useState<ReadonlySet<string>>(new Set());
  const leaveTimers = useRef<number[]>([]);

  // Orders seen since the board opened. The first fetch marks everything as seen; later arrivals flash.
  // Derived during render when `orders` changes (React's "adjust state on prop change" pattern).
  const [arrivals, setArrivals] = useState<{
    orders: Order[] | undefined;
    seen: ReadonlySet<string> | null;
    fresh: ReadonlySet<string>;
  }>({ orders: undefined, seen: null, fresh: new Set() });
  if (orders && orders !== arrivals.orders) {
    const { seen } = arrivals;
    setArrivals({
      orders,
      seen: new Set([...(seen ?? []), ...orders.map((o) => o.id)]),
      fresh: new Set(seen ? orders.filter((o) => !seen.has(o.id)).map((o) => o.id) : []),
    });
  }
  const freshIds = arrivals.fresh;

  useEffect(() => () => leaveTimers.current.forEach((t) => window.clearTimeout(t)), []);

  const filter: StaffFilter = STAFF_FILTERS.find((f) => f.key === filterKey) ?? STAFF_FILTERS[0]!;

  const counts = useMemo(() => countByFilter(orders ?? []), [orders]);

  const visible = useMemo(
    () =>
      (orders ?? [])
        .filter(
          (o) =>
            (matchesFilter(o.status, filter) || leavingIds.has(o.id)) && matchesSearch(o, search),
        )
        .sort(queueOrder),
    [orders, filter, leavingIds, search],
  );

  function selectFilter(key: StaffFilterKey) {
    setFilterKey(key);
    setLeavingIds(new Set());
  }

  function scheduleLeave(id: string) {
    setLeavingIds((prev) => new Set(prev).add(id));
    const timer = window.setTimeout(() => {
      setLeavingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }, LEAVE_MS);
    leaveTimers.current.push(timer);
  }

  /** An order the server moved (a status button, or a verified hand-over): in place on the board, fading out if filtered. */
  function applyUpdated(updated: Order) {
    if (!matchesFilter(updated.status, filter)) scheduleLeave(updated.id);
    mutate((list) => list.map((o) => (o.id === updated.id ? updated : o)));
  }

  async function changeStatus(order: Order, status: OrderStatus) {
    if (!storeId) return;
    setPendingIds((prev) => new Set(prev).add(order.id));
    setActionErrors((prev) => {
      const { [order.id]: _removed, ...rest } = prev;
      return rest;
    });
    try {
      // The commands, not the status patch: a hand-over without the code check is a MANUAL collect.
      const command = COMMAND_FOR[status];
      if (status !== 'COLLECTED' && !command) throw new Error(`No board command for ${status}`);
      applyUpdated(
        command
          ? await commandOrder(storeId, order.id, command)
          : await collectOrder(storeId, order.id, { method: 'MANUAL' }),
      );
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Something went wrong.';
      const unreachable = err instanceof ApiError && err.isUnreachable;
      setActionErrors((prev) => ({
        ...prev,
        [order.id]: { message, unreachable, at: Date.now() },
      }));
      if (err instanceof ApiError && err.code === 'INVALID_STATUS_TRANSITION') retry();
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete(order.id);
        return next;
      });
    }
  }

  // One function for the board's whole life, so memoised cards are not re-rendered by a new prop on every poll; it
  // reaches the current changeStatus (the filter, the store) through the ref.
  const changeStatusRef = useRef(changeStatus);
  useEffect(() => {
    changeStatusRef.current = changeStatus;
  });
  const onChangeStatus = useCallback((o: Order, status: OrderStatus) => {
    void changeStatusRef.current(o, status);
  }, []);

  const onVerify = useCallback((o: Order) => setVerifying(o), []);
  const onOpen = useCallback((o: Order) => setOpenId(o.id), []);
  const opened = openId ? (orders ?? []).find((o) => o.id === openId) : undefined;
  const shownErrors = visibleActionErrors(actionErrors, updatedAt);

  function handleLogout() {
    logout();
    navigate('/login', { replace: true });
  }

  // Not this store's member, and not the owner of a branch by this name: nothing to show here.
  if (!membership && (!isOwner || (brands.data && !branch))) return <Navigate to="/" replace />;
  if (!membership && !branch && brands.error)
    return (
      <ErrorState
        title="Unable to load your stores."
        message={brands.error.message}
        onRetry={brands.reload}
        unreachable={brands.error.isUnreachable}
      />
    );

  return (
    <div className="min-h-dvh">
      <StaffHeader
        storeName={membership?.storeName ?? branch?.name}
        updatedAt={updatedAt}
        offline={error !== null}
        onLogout={handleLogout}
        sound={alert.supported ? { on: alert.on, onChange: alert.toggle } : undefined}
        pause={
          storeId && (
            <PauseControl
              storeId={storeId}
              store={store ?? undefined}
              mutate={mutateStore}
              loadFailed={Boolean(storeError)}
              onRetry={retryStore}
            />
          )
        }
      >
        <PushAsk
          variant="staff"
          className="mt-2"
          enabled={storeFeatures.notifications_push === true}
        />
        {maySeeStock && (
          <div role="group" aria-label="View" className="flex gap-1 pt-2">
            {(['orders', 'stock'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={buttonClasses({ variant: view === v ? 'primary' : 'ghost' })}
              >
                {v === 'orders' ? 'Orders' : 'Stock'}
              </button>
            ))}
          </div>
        )}
        {/* The lanes are the filter from tablet width; the chips are the phone's. */}
        {!stockView && !wide && (
          <StaffFilters value={filterKey} counts={counts} onChange={selectFilter} />
        )}
      </StaffHeader>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {stockView && storeId ? (
          <div className="mx-auto max-w-2xl">
            <StockList store={{ id: storeId, slug: storeSlug }} />
          </div>
        ) : (
          <StaffBoard
            orders={orders}
            visible={visible}
            isLoading={isLoading}
            error={error}
            filter={filter}
            pendingIds={pendingIds}
            actionErrors={shownErrors}
            freshIds={freshIds}
            leavingIds={leavingIds}
            onRetry={retry}
            onShowAll={() => selectFilter('ALL')}
            onChangeStatus={onChangeStatus}
            onVerify={pickupChecked ? onVerify : undefined}
            onOpen={onOpen}
            layout="lanes"
            search={search}
            onSearchChange={setSearch}
            now={minute}
          />
        )}
      </main>
      {opened && storeId && (
        <Suspense
          fallback={
            <div className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface p-4 text-center">
              <p role="status" className="text-sm font-semibold text-ink">
                Opening the order…
              </p>
            </div>
          }
        >
          <OrderDetailSheet
            storeId={storeId}
            order={opened}
            pending={pendingIds.has(opened.id)}
            error={shownErrors[opened.id]}
            offline={error !== null && orders !== null}
            onChangeStatus={onChangeStatus}
            onVerify={pickupChecked ? onVerify : undefined}
            onClose={() => setOpenId(null)}
          />
        </Suspense>
      )}
      {verifying && storeId && (
        <Suspense
          fallback={
            <div className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface p-4 text-center">
              <p role="status" className="text-sm font-semibold text-ink">
                Opening the pickup check…
              </p>
            </div>
          }
        >
          <VerifyPickup
            storeId={storeId}
            order={verifying}
            onClose={() => setVerifying(null)}
            onCollected={applyUpdated}
          />
        </Suspense>
      )}
    </div>
  );
}

const NO_MEMBERSHIPS: never[] = [];

/** `/staff`: the stores this account works at. With one there is nothing to choose, so it goes straight to its board. */
export function StaffStoresPage() {
  // The fallback outside the selector: a new [] on every read would re-render without end (zustand v5).
  const memberships = useAuthStore((s) => s.user?.memberships) ?? NO_MEMBERSHIPS;
  if (memberships.length === 1)
    return <Navigate to={`/staff/${memberships[0]!.storeSlug}`} replace />;
  return (
    <main className="mx-auto max-w-md px-4 py-8">
      <h1 className="mb-4 text-xl font-bold">Choose a store</h1>
      {memberships.length === 0 ? (
        <EmptyState
          icon={StoreIcon}
          title="You are not on a store's team."
          description="Ask a manager to invite you."
          action={
            <ButtonLink to="/" variant="secondary" fullWidth>
              Browse stores
            </ButtonLink>
          }
        />
      ) : (
        <ul className="space-y-3">
          {memberships.map((m) => (
            <li key={m.storeId}>
              <Card padding="none">
                <Link
                  to={`/staff/${m.storeSlug}`}
                  className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 font-semibold"
                >
                  {m.storeName}
                  <span className="text-xs font-normal text-muted">
                    {m.role === 'MANAGER' ? 'Manager' : 'Staff'}
                  </span>
                </Link>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
