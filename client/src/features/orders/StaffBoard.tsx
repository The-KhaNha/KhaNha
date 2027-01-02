import { useMemo, useState, type ReactNode } from 'react';
import { LazyGroup } from '../../components/LazyGroup';
import { CARD_GROUP } from '../../lib/chunked';
import { Inbox, CircleCheck, RefreshCw } from 'lucide-react';
import type { Order, OrderStatus } from '../../types/api';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { Input } from '../../components/Input';
import { ErrorState } from '../../components/ErrorState';
import type { ApiError } from '../../services/api';
import type { StaffFilter } from './orderStatus';
import { useT, type Translate } from '../../lib/i18n';
import { useMediaQuery } from '../../lib/useMediaQuery';
import {
  LANES,
  LANES_MEDIA,
  laneOrders,
  matchesSearch,
  TILE_GRID,
  type CancelChoice,
  type RejectChoice,
} from './staffBoardRules';
import { StaffOrderCard, StaffOrderCardSkeleton } from './StaffOrderCard';
import { StaffPreorders } from './StaffPreorders';
import type { StoreRun } from '../../types/api';

interface StaffBoardProps {
  /** null until the first fetch succeeds. */
  orders: Order[] | null;
  /** Orders matching the active filter (plus the ones still fading out), in queue order. */
  visible: Order[];
  isLoading: boolean;
  error: ApiError | null;
  filter: StaffFilter;
  pendingIds: ReadonlySet<string>;
  actionErrors: Record<string, string>;
  freshIds: ReadonlySet<string>;
  leavingIds: ReadonlySet<string>;
  onRetry: () => void;
  onShowAll: () => void;
  onChangeStatus: (order: Order, status: OrderStatus, cancel?: CancelChoice) => void;
  onReject?: (order: Order, choice: RejectChoice) => void;
  /** Whether the caller may mark items sold out (stock.update); the reject sheet offers it only then. */
  canEditStock?: boolean;
  onVerify?: (order: Order) => void;
  /** Opens an order's detail sheet. */
  onOpen?: (order: Order) => void;
  /** `grid`: one list of tickets. `lanes`: from tablet width, a column per stage (a phone keeps the one list). */
  layout?: 'grid' | 'lanes';
  /** The search text (token or name); the lanes layout shows the field. */
  search?: string;
  onSearchChange?: (text: string) => void;
  /** The board's clock (ms, once a minute) for the tickets' "Late" and "ago". */
  now?: number;
  /** Shown with any connection problem, beside the warning and under "Unable to load orders" (the dashboard offers "Pause
   * online orders" there). */
  connectionAction?: ReactNode;
  /** Pre-orders (P7-B.5): the store's runs, and the orders waiting for a cutoff (kept out of `orders`). */
  preorders?: {
    storeId: string;
    runs: StoreRun[] | null;
    waiting: Order[];
    error: ApiError | null;
    onRetry: () => void;
    /** A batch moved, or was refused: load the orders and the runs again. */
    onMoved: () => void;
  };
}

/** Equal columns, one per lane; lanes wrap only when large text leaves one under 8rem (four at 768px would spill). */
const LANE_GRID = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2';

/** The tile grid with its loading, error and empty states. Rows stretch so tile actions align. */
export function StaffBoard({
  orders,
  visible,
  isLoading,
  error,
  filter,
  pendingIds,
  actionErrors,
  freshIds,
  leavingIds,
  onRetry,
  onShowAll,
  onChangeStatus,
  onReject,
  canEditStock,
  onVerify,
  onOpen,
  layout = 'grid',
  search = '',
  onSearchChange,
  now,
  connectionAction,
  preorders,
}: StaffBoardProps) {
  const t = useT();
  const wide = useMediaQuery(LANES_MEDIA);
  const [showDone, setShowDone] = useState(false);
  const lanes = useMemo(() => laneOrders(orders ?? [], search), [orders, search]);
  // The board has loaded once and the last poll failed: its actions would only fail too.
  const offline = error !== null && orders !== null;
  if (isLoading) {
    return (
      <div className={TILE_GRID} aria-busy aria-label={t('Loading orders')}>
        {Array.from({ length: 6 }, (_, i) => (
          <StaffOrderCardSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (error && !orders) {
    return (
      <div className="mx-auto max-w-md">
        <ErrorState
          title={t('Unable to load orders.')}
          message={error.message}
          onRetry={onRetry}
          unreachable={error.isUnreachable}
          code={error.code}
        />
        {connectionAction && <div className="mt-4 flex justify-center">{connectionAction}</div>}
      </div>
    );
  }

  const lanesView = layout === 'lanes' && wide;
  // The "To accept" lane is there only while an order waits for the store (the flow may be off); Done is asked for.
  const shownLanes = LANES.filter((lane) =>
    lane.key === 'COLLECTED' ? showDone : lane.key !== 'ACCEPT' || lanes.ACCEPT.length > 0,
  );
  // Shown on the empty-search state too, so a failed poll is not mistaken for "no match".
  const connectionWarning = error && (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <p
        role="status"
        className="inline-flex items-center gap-2 rounded-full bg-gold-50 px-4 py-2 text-caption font-semibold text-gold-700 animate-fade-in"
      >
        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden />{' '}
        {t('Connection lost — retrying…')}
      </p>
      {connectionAction}
    </div>
  );

  // One parent per list, keyed by order, so a card keeps its state (an open "Cancel order" confirmation, focus) when
  // orders before it leave. Each mounts only as it nears the screen: a board of hundreds of orders mounted every
  // card at load (perf-auditor, P3 close). The first rows are on screen.
  // A tile drops its status pill only where the lane's heading already names the one status.
  const cards = (list: Order[], waiting = false, showStatus = true) =>
    list.map((order, at) => (
      <LazyGroup
        key={order.id}
        eager={at < CARD_GROUP}
        // The grid item now: min-w-0, or a long word in the card widens the page at large text.
        className="min-w-0"
        placeholderClassName="h-40"
      >
        {() => (
          <StaffOrderCard
            order={order}
            pending={pendingIds.has(order.id)}
            error={actionErrors[order.id]}
            fresh={freshIds.has(order.id)}
            leaving={leavingIds.has(order.id)}
            onChangeStatus={onChangeStatus}
            onReject={onReject}
            canEditStock={canEditStock}
            onVerify={onVerify}
            onOpen={onOpen}
            offline={offline}
            waiting={waiting}
            showStatus={showStatus}
            now={now}
          />
        )}
      </LazyGroup>
    ));

  const preorderLane = () =>
    preorders && (
      <StaffPreorders
        {...preorders}
        waiting={preorders.waiting.filter((order) => matchesSearch(order, search))}
        searching={search.trim() !== ''}
        offline={offline}
        cards={cards}
      />
    );

  if (visible.length === 0 && !lanesView) {
    const showingAll = filter.statuses === null;
    const searching = search.trim() !== '';
    return (
      <>
        {layout === 'lanes' && <BoardSearch value={search} onChange={onSearchChange} />}
        {connectionWarning}
        {preorderLane()}
        <div className="mx-auto max-w-md">
          <EmptyState
            icon={Inbox}
            tone="neutral"
            title={searching ? t('No order matches.') : t('No orders right now.')}
            description={emptyDescription(search.trim(), filter, t)}
            action={
              showingAll ? undefined : (
                <Button variant="secondary" onClick={onShowAll}>
                  {t('Show all orders')}
                </Button>
              )
            }
          />
        </div>
      </>
    );
  }

  return (
    <>
      {layout === 'lanes' && (
        <BoardSearch
          value={search}
          onChange={onSearchChange}
          done={
            lanesView
              ? {
                  shown: showDone,
                  count: lanes.COLLECTED.length,
                  onToggle: () => setShowDone((s) => !s),
                }
              : undefined
          }
        />
      )}
      {connectionWarning}
      {preorderLane()}
      {lanesView ? (
        <div className={LANE_GRID}>
          {shownLanes.map((lane) => {
            const list = lanes[lane.key as keyof typeof lanes];
            return (
              <section key={lane.key} aria-label={t(lane.label)} className="min-w-0">
                <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-ink">
                  {t(lane.label)}
                  <span className="rounded-full bg-surface-2 px-2 py-0.5 text-2xs font-bold tabular-nums text-muted">
                    {list.length}
                  </span>
                </h2>
                {list.length === 0 ? (
                  <p className="rounded-card border border-dashed border-line px-3 py-6 text-center text-caption text-muted">
                    {t('Nothing here')}
                  </p>
                ) : (
                  <div className={TILE_GRID}>{cards(list, false, lane.statuses?.length !== 1)}</div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div className={TILE_GRID}>{cards(visible)}</div>
      )}
    </>
  );
}

/** The empty board's explanation: what was searched for, or which filter is empty. */
function emptyDescription(query: string, filter: StaffFilter, t: Translate): string {
  const showingAll = filter.statuses === null;
  if (query !== '')
    return showingAll
      ? t('Nothing for “{query}” in any lane.', { query })
      : t('Nothing for “{query}” in “{filter}”.', { query, filter: t(filter.label) });
  if (showingAll) return t('New orders will appear here automatically as customers place them.');
  return t('Nothing in “{filter}” at the moment.', { filter: t(filter.label) });
}

interface BoardSearchProps {
  value: string;
  onChange?: (text: string) => void;
  /** Wide layouts only: the Done lane is hidden until asked for. */
  done?: { shown: boolean; count: number; onToggle: () => void };
}

/** The lanes layout's toolbar: find a ticket by token or name, and show or hide the Done lane. */
function BoardSearch({ value, onChange, done }: BoardSearchProps) {
  const t = useT();
  return (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <Input
        label={t('Search orders')}
        type="search"
        inputMode="search"
        autoComplete="off"
        placeholder={t('Token or name, e.g. 482')}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        className="min-w-0 flex-1 basis-56"
        maxLength={40}
      />
      {done && (
        <Button
          variant={done.shown ? 'primary' : 'secondary'}
          aria-pressed={done.shown}
          onClick={done.onToggle}
          iconLeft={<CircleCheck className="h-4 w-4" aria-hidden />}
        >
          {done.shown ? t('Hide done') : t('Show done ({count})', { count: done.count })}
        </Button>
      )}
    </div>
  );
}
