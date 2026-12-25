import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2 } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Pill } from '../../components/Pill';
import { Select } from '../../components/Select';
import { Skeleton } from '../../components/Skeleton';
import { TimeText } from '../../components/TimeText';
import { VALIDATION } from '../config/fallbacks';
import { errorText } from '../../lib/errorText';
import { useResource } from '../../lib/useResource';
import { ApiError } from '../../services/api';
import { fetchAdminStores, moveStore, type StoreMove } from '../../services/admin';
import type { AdminStore, StoreStatus } from '../../types/api';
import { useMfaRecheck } from './adminGate';
import { adminHref } from './adminRules';
import { readinessText, storeMoves, storeStatus } from './adminStatus';

const FILTERS = [
  { value: '', label: 'Every status' },
  { value: 'ACTIVE', label: 'Live' },
  { value: 'SUSPENDED', label: 'Suspended' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'ARCHIVED', label: 'Archived' },
];

const MOVE_COPY: Record<StoreMove, { label: string; title: string; text: string }> = {
  suspend: {
    label: 'Suspend',
    title: 'Suspend this store?',
    text: 'It leaves the store list and takes no new orders. Orders already paid still go through the kitchen.',
  },
  restore: {
    label: 'Restore',
    title: 'Restore this store?',
    text: 'It is back on the store list and takes orders again.',
  },
  archive: {
    label: 'Archive',
    title: 'Archive this store?',
    text: 'It closes for good: an archived store cannot be restored.',
  },
};

/**
 * `/admin/stores` (P7.4): every branch with its brand, status and go-live checklist. An admin suspends, restores or
 * archives one by typing its web address and a reason, and opens its read-only support view.
 */
export function AdminStores() {
  const [status, setStatus] = useState<StoreStatus | ''>('');
  const { data, isLoading, error, reload, mutate } = useResource(
    () => fetchAdminStores(status || undefined),
    { key: `admin:stores:${status}` },
  );
  const [asking, setAsking] = useState<{ store: AdminStore; move: StoreMove } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  useMfaRecheck(
    error ??
      (failure instanceof ApiError ? failure : moreError instanceof ApiError ? moreError : null),
  );

  if (error?.code === 'MFA_REQUIRED') return null;

  async function confirm(reason = '') {
    if (!asking) return;
    setBusy(true);
    setFailure(null);
    try {
      const saved = await moveStore(asking.store.id, asking.move, reason);
      mutate((page) => ({
        ...page,
        stores: page.stores.map((s) => (s.id === saved.id ? saved : s)),
      }));
      setAsking(null);
    } catch (err) {
      setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  async function loadMore(cursor: number) {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchAdminStores(status || undefined, cursor);
      mutate((shown) => ({
        stores: [...shown.stores, ...page.stores],
        nextCursor: page.nextCursor,
      }));
    } catch (err) {
      setMoreError(err);
    } finally {
      setLoadingMore(false);
    }
  }

  const cursor = data?.nextCursor ?? null;
  return (
    <section aria-label="Stores" className="space-y-4">
      <Select
        label="Status"
        value={status}
        options={FILTERS}
        onChange={(value) => setStatus(value as StoreStatus | '')}
      />
      {isLoading ? (
        <div aria-busy aria-label="Loading stores" className="space-y-3">
          <Skeleton className="h-28 w-full rounded-card" />
          <Skeleton className="h-28 w-full rounded-card" />
        </div>
      ) : error || !data ? (
        <ErrorState
          compact
          unreachable={error?.isUnreachable}
          title="Stores didn't load"
          message={error?.message}
          onRetry={reload}
        />
      ) : data.stores.length === 0 ? (
        <EmptyState
          icon={Building2}
          tone="neutral"
          title={status ? 'No stores with this status' : 'No stores yet'}
          description="A store shows here once its brand opens it."
        />
      ) : (
        <ul className="space-y-3">
          {data.stores.map((store) => (
            <li key={store.id}>
              <StoreRow store={store} onMove={(move) => setAsking({ store, move })} />
            </li>
          ))}
        </ul>
      )}
      {moreError !== null && (
        <p role="alert" className="text-sm font-semibold text-brand-700">
          {errorText(moreError, 'Something went wrong.')}
        </p>
      )}
      {cursor !== null && (
        <Button
          variant="secondary"
          fullWidth
          loading={loadingMore}
          onClick={() => void loadMore(cursor)}
        >
          {moreError === null ? 'Load more' : 'Try again'}
        </Button>
      )}
      {asking && (
        <ConfirmSheet
          title={MOVE_COPY[asking.move].title}
          text={`${asking.store.name} (${asking.store.brand.name}). ${MOVE_COPY[asking.move].text}`}
          confirmLabel={MOVE_COPY[asking.move].label}
          tone={asking.move === 'restore' ? 'primary' : 'danger'}
          confirmWord={asking.store.slug}
          reasonMax={VALIDATION.store.statusReasonMax}
          busy={busy}
          onConfirm={(reason) => void confirm(reason)}
          onCancel={() => {
            setAsking(null);
            setFailure(null);
          }}
        >
          {failure !== null && (
            <p role="alert" className="mt-3 text-sm font-semibold text-brand-700">
              {errorText(failure, 'Something went wrong.')}
            </p>
          )}
        </ConfirmSheet>
      )}
    </section>
  );
}

function StoreRow({ store, onMove }: { store: AdminStore; onMove: (move: StoreMove) => void }) {
  const { label, tone } = storeStatus(store.status);
  return (
    <Card padding="lg" className="space-y-2">
      <div className="min-w-0 space-y-1 wrap-anywhere">
        <h2 className="font-bold">
          {store.name} <span className="text-muted">· {store.brand.name}</span>
        </h2>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <Pill tone={tone}>{label}</Pill>
          <span>{readinessText(store.missing)}</span>
        </p>
        {store.statusReason && (
          <p className="text-sm text-muted">
            {store.statusReason}
            {store.statusChangedAt && (
              <>
                {' · '}
                <TimeText iso={store.statusChangedAt} withDay />
              </>
            )}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Link
          to={`${adminHref('stores')}/${store.id}`}
          className="inline-flex min-h-11 items-center px-2 font-semibold text-brand-700 underline"
          aria-label={`View ${store.name}`}
        >
          View
        </Link>
        {storeMoves(store.status).map((move) => (
          <Button
            key={move}
            variant="ghost"
            aria-label={`${MOVE_COPY[move].label} ${store.name}`}
            onClick={() => onMove(move)}
          >
            {MOVE_COPY[move].label}
          </Button>
        ))}
      </div>
    </Card>
  );
}
