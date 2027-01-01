import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { RefreshCw, X } from 'lucide-react';
import { IconButton } from '../components/IconButton';
import { buttonClasses } from '../components/Button';
import { PageBoundary } from '../components/PageBoundary';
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
import { StaffOrderCardSkeleton } from '../features/orders/StaffOrderCard';
import { StaffHeader } from '../features/orders/StaffHeader';
import { useOrders } from '../features/orders/useOrders';
import { useOrderRuns } from '../features/orders/useOrderRuns';
import { useOrderAlert } from '../features/orders/useOrderAlert';
import { useNow } from '../lib/useNow';
import {
  LANES_MEDIA,
  countByFilter,
  matchesSearch,
  queueOrder,
  splitPreorders,
  alertOrders,
  visibleActionErrors,
  type CancelChoice,
  type RejectChoice,
  type StaffActionError,
} from '../features/orders/staffBoardRules';
import { ApiError } from '../services/api';
import { collectOrder, commandOrder, rejectOrder, type OrderCommand } from '../services/orders';
import { markSoldOut } from '../services/stock';
import { StockList } from '../features/stock/StockList';
import { canSeeStock } from '../features/stock/stockRules';
import { useMyBrands } from '../features/manage/useManage';
import { manageHome, ownedBranch, storeHref } from '../features/manage/manageRules';
import { StaffShellNav } from '../features/manage/StaffShellNav';
import { ErrorState } from '../components/ErrorState';
import { PushAsk } from '../features/notifications/PushAsk';
import { useChats } from '../features/whatsapp/useChats';
import { rememberStore } from '../lib/hosts';
import { errorText } from '../lib/errorText';
import { tr, useT } from '../lib/i18n';
import { pickupHeadline } from '../features/orders/pickupRules';

// The ticket in full opens on a tap, like the check at the counter below: not part of the board's first paint.
const OrderDetailSheet = lazy(() =>
  import('../features/orders/OrderDetailSheet').then((m) => ({ default: m.OrderDetailSheet })),
);

// The check at the counter (camera, code field) opens on a tap: not part of the board's first paint.
const VerifyPickup = lazy(() =>
  import('../features/orders/VerifyPickup').then((m) => ({ default: m.VerifyPickup })),
);

// The WhatsApp inbox (P7-B.3b): its own chunk, fetched only when the tab is opened.
const WhatsAppInbox = lazy(() => import('../features/whatsapp/WhatsAppInbox'));

/** The bar over the board while a lazy sheet's chunk loads. */
const SheetLoading = ({ label }: { label: string }) => (
  <div className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface p-4 text-center">
    <p role="status" className="text-sm font-semibold text-ink">
      {label}
    </p>
  </div>
);

/** The 200ms --animate-card-leave plus a 20ms margin, so the card is removed just after it finishes fading. */
const LEAVE_MS = 220;

/** The board command for a target status. No entry, no move: an unknown target never falls through to a cancel. */
const COMMAND_FOR: Partial<Record<OrderStatus, OrderCommand>> = {
  PLACED: 'accept',
  PREPARING: 'start',
  READY: 'ready',
  CANCELLED: 'cancel',
};

/** The kitchen board: owns polling, filtering and status changes; the header, filters and grid are presentational. */
export function StaffDashboardPage() {
  const t = useT();
  const { storeSlug = '' } = useParams();
  // The board hides the staff tabs, so it records the store for their Orders tab itself.
  useEffect(() => {
    if (storeSlug) rememberStore(storeSlug);
  }, [storeSlug]);
  const membership = useAuthStore((s) =>
    s.user?.memberships.find((m) => m.storeSlug === storeSlug),
  );
  // A brand owner works any branch with no membership (orders.view, orders.transition, stock.update).
  const isOwner = useAuthStore((s) => (s.user?.ownedBrands.length ?? 0) > 0);
  const isAdmin = useAuthStore((s) => s.user?.role === 'ADMIN');
  // Resolved even with a membership: the server gives OWNER precedence for stock.update over a STAFF row's switch.
  const brands = useMyBrands(isOwner);
  const branch = ownedBranch(brands.data, storeSlug);
  const storeId = membership?.storeId ?? branch?.id;
  const maySeeStock = branch !== null || canSeeStock(membership);
  const { polling } = useConfig();
  // Store-aware: a flag limited to some stores is read for this one. Never the site-wide value in its place: with no
  // answer and no saved copy the board waits (below) rather than show flags this store may not have.
  const settings = useStoreFeatures(storeId, polling.staffBoardMs);
  const storeFeatures = settings.features ?? {};
  const waitingForSettings = storeId !== undefined && settings.features === null;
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
  const preordersOn = storeFeatures.order_windows === true;
  const runs = useOrderRuns(storeId, preordersOn);
  const runsLoading = preordersOn && runs.data === null && runs.error === null;
  // A store with pre-orders off keeps none waiting, whatever an earlier read left. While the reads fail, the last copy
  // cannot say a cutoff has passed, so this device's clock does: that run's orders join the live lanes.
  const shownRuns = useMemo(() => {
    if (!preordersOn || !runs.data) return null;
    if (!runs.error) return runs.data;
    return runs.data.map((r) => ({ ...r, closed: r.closed || Date.parse(r.cutoffAt) <= minute }));
  }, [preordersOn, runs.data, runs.error, minute]);
  // Pre-orders still waiting for their cutoff are out of the live lanes, the chips and their counts.
  const { live, waiting: preordersWaiting } = useMemo(
    () => splitPreorders(orders ?? [], shownRuns, runsLoading),
    [orders, shownRuns, runsLoading],
  );
  // A pre-order placed days ahead is no news for the kitchen now: it rings when its cutoff brings it into the lanes.
  const alert = useOrderAlert(alertOrders(orders, live, runsLoading));
  const wide = useMediaQuery(LANES_MEDIA);
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();

  const [filterKey, setFilterKey] = useState<StaffFilterKey>('ALL');
  const [view, setView] = useState<'orders' | 'stock' | 'whatsapp'>('orders');
  const stockView = view === 'stock' && maySeeStock;
  // Polled only while the store's chat is on; the tab shows while the café keeps its inbox.
  const chats = useChats(storeId, storeFeatures.whatsapp_chat === true);
  const inboxOn = chats.data?.inbox === true;
  // An open inbox stays mounted when a poll says the inbox is off (it shows its off state); only opening it needs it on.
  const inboxView = view === 'whatsapp' && chats.data != null;
  const views = [
    'orders' as const,
    ...(maySeeStock ? ['stock' as const] : []),
    ...(inboxOn || inboxView ? ['whatsapp' as const] : []),
  ];
  // Chats the staff have (P16 lists the bot's too): the tab counts the customers waiting for a person.
  const waiting = chats.data?.chats.filter((chat) => chat.mode === 'STAFF').length ?? 0;
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const [actionErrors, setActionErrors] = useState<Record<string, StaffActionError>>({});
  // Follow-up failures of a rejection (the stock call). Page-level and kept until dismissed: the rejected card
  // leaves for the Done lane, and a poll must not clear it.
  const [soldOutNotices, setSoldOutNotices] = useState<{ id: string; token: string }[]>([]);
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

  const counts = useMemo(() => countByFilter(live), [live]);

  const visible = useMemo(
    () =>
      queueOrder(
        live.filter(
          (o) =>
            (matchesFilter(o.status, filter) || leavingIds.has(o.id)) && matchesSearch(o, search),
        ),
      ),
    [live, filter, leavingIds, search],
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
    // The answer carries no `prep`: the ticket keeps its slot while it fades, so no other one slides under the finger.
    mutate((list) =>
      list.map((o) =>
        o.id === updated.id ? { ...updated, prep: o.prep && { ...o.prep, batch: null } } : o,
      ),
    );
    // A pre-order's move changes its run's counts, which pick the batch buttons.
    if (updated.preorder) runs.reload();
    // An order that left the kitchen's line changes what its neighbours are cooked with: ask for the line again.
    if (orders?.some((o) => o.id === updated.id && o.prep))
      leaveTimers.current.push(window.setTimeout(retry, LEAVE_MS));
  }

  async function changeStatus(order: Order, status: OrderStatus, cancel?: CancelChoice) {
    await runAction(order, async (sid) => {
      // The commands, not the status patch: a hand-over without the code check is a MANUAL collect.
      const command = COMMAND_FOR[status];
      if (status !== 'COLLECTED' && !command) throw new Error(`No board command for ${status}`);
      return command
        ? commandOrder(sid, order.id, command, command === 'cancel' ? cancel : undefined)
        : collectOrder(sid, order.id, { method: 'MANUAL' });
    });
  }

  async function reject(order: Order, { soldOut, ...body }: RejectChoice) {
    await runAction(
      order,
      (sid) => rejectOrder(sid, order.id, body),
      // After the rejection, which puts the order's units back: marking them sold out first would be undone. The order
      // is rejected and refunded whatever this does, so its failure gets its own message and the card shows REJECTED.
      soldOut
        ? {
            run: (sid, updated) =>
              markSoldOut(
                sid,
                updated.items.map((item) => item.menuItemId),
              ),
          }
        : undefined,
    );
  }

  /** One board action on one order: pending while it runs, its failure shown on that card, the result in place. */
  async function runAction(
    order: Order,
    act: (storeId: string) => Promise<Order>,
    followUp?: {
      run: (storeId: string, updated: Order) => Promise<unknown>;
      /** `run` failing raises a page notice, not a card error: the order's own change already stands. */
    },
  ) {
    if (!storeId) return;
    setPendingIds((prev) => new Set(prev).add(order.id));
    setActionErrors((prev) => {
      const { [order.id]: _removed, ...rest } = prev;
      return rest;
    });
    let updated: Order;
    try {
      updated = await act(storeId);
    } catch (err) {
      showActionError(order, errorText(err, tr('Something went wrong.')), err);
      if (err instanceof ApiError && err.code === 'INVALID_STATUS_TRANSITION') retry();
      leavePending(order);
      return;
    }
    applyUpdated(updated);
    if (followUp) {
      try {
        await followUp.run(storeId, updated);
      } catch {
        const token = pickupHeadline(updated);
        setSoldOutNotices((prev) =>
          prev.some((n) => n.id === updated.id) ? prev : [...prev, { id: updated.id, token }],
        );
      }
    }
    leavePending(order);
  }

  function showActionError(order: Order, message: string, err: unknown) {
    const unreachable = err instanceof ApiError && err.isUnreachable;
    setActionErrors((prev) => ({
      ...prev,
      [order.id]: { message, unreachable, at: Date.now() },
    }));
  }

  function leavePending(order: Order) {
    setPendingIds((prev) => {
      const next = new Set(prev);
      next.delete(order.id);
      return next;
    });
  }

  // One function for the board's whole life, so memoised cards are not re-rendered by a new prop on every poll; it
  // reaches the current changeStatus (the filter, the store) through the ref.
  const changeStatusRef = useRef(changeStatus);
  useEffect(() => {
    changeStatusRef.current = changeStatus;
  });
  const onChangeStatus = useCallback((o: Order, status: OrderStatus, cancel?: CancelChoice) => {
    void changeStatusRef.current(o, status, cancel);
  }, []);

  const rejectRef = useRef(reject);
  useEffect(() => {
    rejectRef.current = reject;
  });
  const onReject = useCallback((o: Order, choice: RejectChoice) => {
    void rejectRef.current(o, choice);
  }, []);

  const onVerify = useCallback((o: Order) => setVerifying(o), []);
  const onOpen = useCallback((o: Order) => setOpenId(o.id), []);
  const opened = openId ? (orders ?? []).find((o) => o.id === openId) : undefined;
  const shownErrors = visibleActionErrors(actionErrors, updatedAt);

  function handleLogout() {
    logout();
    navigate('/login', { replace: true });
  }

  // The board is a kitchen's: a brand template has none, and an admin with no role here only has Manage.
  const isTemplate = (brands.data ?? []).some((b) => b.template?.slug === storeSlug);
  if (!membership && (isTemplate || (isAdmin && (!isOwner || (brands.data && !branch)))))
    return <Navigate to={storeHref(storeSlug, 'manage', manageHome(isTemplate))} replace />;
  // Not this store's member, and not the owner of a branch by this name: nothing to show here.
  if (!membership && (!isOwner || (brands.data && !branch))) return <Navigate to="/" replace />;
  if (!membership && !branch && brands.error)
    return (
      <ErrorState
        title={t('Unable to load your stores.')}
        message={brands.error.message}
        onRetry={brands.reload}
        unreachable={brands.error.isUnreachable}
      />
    );

  // "Pause online orders" for when the board cannot reach the server: its own message, preset for an outage.
  const outagePause = (id: string) => (
    <PauseControl
      outage
      storeId={id}
      store={store ?? undefined}
      mutate={mutateStore}
      onRetry={retryStore}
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
        <StaffShellNav slug={storeSlug} active="board" brands={brands} />
        <PushAsk
          variant="staff"
          className="mt-2"
          enabled={storeFeatures.notifications_push === true}
        />
        {views.length > 1 && (
          <div role="group" aria-label={t('View')} className="flex flex-wrap gap-1 pt-2">
            {views.map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={buttonClasses({ variant: view === v ? 'primary' : 'ghost' })}
              >
                {v === 'orders'
                  ? t('Orders')
                  : v === 'stock'
                    ? t('Stock')
                    : waiting > 0
                      ? t('WhatsApp ({n})', { n: waiting })
                      : t('WhatsApp')}
              </button>
            ))}
          </div>
        )}
        {/* The lanes are the filter from tablet width; the chips are the phone's. */}
        {!stockView && !inboxView && !wide && (
          <StaffFilters value={filterKey} counts={counts} onChange={selectFilter} />
        )}
      </StaffHeader>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {settings.usingSaved && (
          <p
            role="status"
            className="mb-4 inline-flex items-center gap-2 rounded-full bg-gold-50 px-4 py-2 text-caption font-semibold text-gold-700"
          >
            <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden />{' '}
            {t('Using saved café settings — reconnecting')}
          </p>
        )}
        {/* Before any answer there is no tab to carry this error, so the page shows it. */}
        {storeFeatures.whatsapp_chat === true && chats.error && !chats.data && (
          <ErrorState
            compact
            title={t("Can't load the WhatsApp chats")}
            message={chats.error.message}
            onRetry={chats.reload}
            retryLabel={t('Retry')}
            unreachable={chats.error.isUnreachable}
            className="mb-4"
          />
        )}
        {soldOutNotices.map((n) => (
          <div
            key={n.id}
            role="status"
            className="mb-4 flex items-start gap-3 rounded-2xl bg-gold-50 px-4 py-3 text-gold-700"
          >
            <p className="min-w-0 flex-1 wrap-anywhere text-sm font-semibold leading-snug">
              {t("Order {token} rejected, but the items weren't marked sold out.", {
                token: n.token,
              })}
            </p>
            {/* 44px to tap; the negative margins keep the notice's compact corner. */}
            <IconButton
              label={t('Dismiss')}
              tone="gold"
              onClick={() => setSoldOutNotices((prev) => prev.filter((x) => x.id !== n.id))}
              className="-mr-3 -mt-2.5"
              icon={<X className="h-4 w-4" aria-hidden />}
            />
          </div>
        ))}
        {waitingForSettings && storeId ? (
          settings.failed ? (
            <div className="mx-auto max-w-md space-y-4">
              <ErrorState
                title={t("Can't load this café's settings — retrying")}
                message={settings.failed.message}
                onRetry={settings.retry}
                retryLabel={t('Retry')}
                unreachable={settings.failed.isUnreachable}
                code={settings.failed.code}
              />
              {outagePause(storeId)}
            </div>
          ) : (
            <div
              className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
              aria-busy
              aria-label={t('Loading café settings')}
            >
              {Array.from({ length: 3 }, (_, i) => (
                <StaffOrderCardSkeleton key={i} />
              ))}
            </div>
          )
        ) : inboxView && storeId ? (
          <div className="mx-auto max-w-2xl">
            <Suspense fallback={<SheetLoading label={t('Opening the chats…')} />}>
              <WhatsAppInbox storeId={storeId} chats={chats} />
            </Suspense>
          </div>
        ) : stockView && storeId ? (
          <div className="mx-auto max-w-2xl">
            <StockList store={{ id: storeId, slug: storeSlug }} />
          </div>
        ) : (
          <StaffBoard
            orders={orders && live}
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
            onReject={onReject}
            canEditStock={maySeeStock}
            onVerify={pickupChecked ? onVerify : undefined}
            onOpen={onOpen}
            layout="lanes"
            search={search}
            onSearchChange={setSearch}
            now={minute}
            connectionAction={storeId ? outagePause(storeId) : undefined}
            preorders={
              storeId && preordersOn
                ? {
                    storeId,
                    runs: shownRuns,
                    waiting: preordersWaiting,
                    error: runs.error,
                    onRetry: runs.reload,
                    onMoved: () => {
                      retry();
                      runs.reload();
                    },
                  }
                : undefined
            }
          />
        )}
      </main>
      {opened && storeId && (
        // A failed chunk here must not replace the live board: the bar shows over it and the tickets stay.
        <PageBoundary scope="sheet" onDismiss={() => setOpenId(null)}>
          <Suspense fallback={<SheetLoading label={t('Opening the order…')} />}>
            <OrderDetailSheet
              storeId={storeId}
              order={opened}
              pending={pendingIds.has(opened.id)}
              error={shownErrors[opened.id]}
              offline={error !== null && orders !== null}
              onChangeStatus={onChangeStatus}
              onReject={onReject}
              canEditStock={maySeeStock}
              onVerify={pickupChecked ? onVerify : undefined}
              onClose={() => setOpenId(null)}
            />
          </Suspense>
        </PageBoundary>
      )}
      {verifying && storeId && (
        <PageBoundary scope="sheet" onDismiss={() => setVerifying(null)}>
          <Suspense fallback={<SheetLoading label={t('Opening the pickup check…')} />}>
            <VerifyPickup
              storeId={storeId}
              order={verifying}
              onClose={() => setVerifying(null)}
              onCollected={applyUpdated}
            />
          </Suspense>
        </PageBoundary>
      )}
    </div>
  );
}
