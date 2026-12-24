import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { History } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Input } from '../../components/Input';
import { Select } from '../../components/Select';
import { Skeleton } from '../../components/Skeleton';
import { TimeText } from '../../components/TimeText';
import { errorText } from '../../lib/errorText';
import { useResource } from '../../lib/useResource';
import { fetchAdminAudit, type AuditQuery } from '../../services/admin';
import { ApiError } from '../../services/api';
import type { AdminAuditEntry } from '../../types/api';
import { useMfaRecheck } from './adminGate';
import {
  AUDIT_ENTITY_TYPES,
  auditDayIso,
  changeLines,
  entityTypeName,
  formatAuditValue,
} from './auditRules';

const FILTERS = ['entityType', 'entityId', 'actorId', 'from', 'to'] as const;
type Filters = Partial<Record<(typeof FILTERS)[number], string>>;

const LINES_SHOWN = 3;

const typeOptions = [
  { value: '', label: 'All changes' },
  ...AUDIT_ENTITY_TYPES.map((type) => ({ value: type, label: entityTypeName(type) })),
];

/** `/admin/audit`: who changed what, and when. The filters live in the URL, so a view of one record can be linked. */
export function AuditLog() {
  const [params, setParams] = useSearchParams();
  const filters: Filters = {};
  for (const name of FILTERS) {
    const value = params.get(name);
    if (value) filters[name] = value;
  }

  const set = (changes: Filters) => {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    setParams(next);
  };

  const narrowed = [
    filters.entityId && `Only record ${filters.entityId}`,
    filters.actorId && `Only changes by ${filters.actorId}`,
  ].filter(Boolean);

  return (
    <section aria-label="Audit log" className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label="Kind of record"
          className="sm:col-span-2"
          value={filters.entityType ?? ''}
          options={typeOptions}
          // An id belongs to one kind of record, so it goes when the kind changes.
          onChange={(entityType) => set({ entityType, entityId: '' })}
        />
        <Input
          label="From"
          type="date"
          value={filters.from ?? ''}
          onChange={(event) => set({ from: event.target.value })}
        />
        <Input
          label="To"
          type="date"
          value={filters.to ?? ''}
          onChange={(event) => set({ to: event.target.value })}
        />
      </div>
      {narrowed.map((text) => (
        <p key={String(text)} className="text-sm text-muted wrap-anywhere">
          {text}
        </p>
      ))}
      {Object.keys(filters).length > 0 && (
        <Button variant="ghost" onClick={() => setParams({})}>
          Clear filters
        </Button>
      )}
      {/* Keyed by the filters: a change starts over, and a page still loading for the old ones lands nowhere. */}
      <Entries key={JSON.stringify(filters)} filters={filters} onFilter={set} />
    </section>
  );
}

function Entries({ filters, onFilter }: { filters: Filters; onFilter: (f: Filters) => void }) {
  const query: AuditQuery = {
    ...filters,
    ...(filters.from && { from: auditDayIso(filters.from) }),
    ...(filters.to && { to: auditDayIso(filters.to, 1) }),
  };
  const { data, isLoading, error, reload, mutate } = useResource(() => fetchAdminAudit(query), {
    key: `admin:audit:${JSON.stringify(filters)}`,
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  useMfaRecheck(error ?? (moreError instanceof ApiError ? moreError : null));

  if (error?.code === 'MFA_REQUIRED') return null;

  async function loadMore(before: number) {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchAdminAudit({ ...query, before });
      mutate((shown) => ({
        entries: [...shown.entries, ...page.entries],
        nextCursor: page.nextCursor,
      }));
    } catch (err) {
      setMoreError(err);
    } finally {
      setLoadingMore(false);
    }
  }

  if (isLoading)
    return (
      <div aria-busy aria-label="Loading the audit log" className="space-y-3">
        <Skeleton className="h-28 w-full rounded-card" />
        <Skeleton className="h-28 w-full rounded-card" />
      </div>
    );
  if (error || !data)
    return (
      <ErrorState
        compact
        unreachable={error?.isUnreachable}
        title="The audit log didn't load"
        message={error?.message}
        onRetry={reload}
      />
    );
  if (data.entries.length === 0)
    return <EmptyState icon={History} tone="neutral" title="Nothing recorded for these filters" />;

  const cursor = data.nextCursor;
  return (
    <>
      <ul className="space-y-3">
        {data.entries.map((entry) => (
          <li key={entry.id}>
            <Entry entry={entry} onFilter={onFilter} />
          </li>
        ))}
      </ul>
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
          Load more
        </Button>
      )}
    </>
  );
}

function Entry({ entry, onFilter }: { entry: AdminAuditEntry; onFilter: (f: Filters) => void }) {
  const [all, setAll] = useState(false);
  const lines = changeLines(entry.changes);
  const actor = entry.actorName ?? entry.actorType;
  const { actorId } = entry;

  return (
    <Card className="space-y-2 wrap-anywhere">
      <h2 className="font-bold">{entry.action}</h2>
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
        {actorId ? (
          <button
            type="button"
            onClick={() => onFilter({ actorId })}
            className="min-h-11 min-w-11 text-left font-semibold text-brand-700 underline"
          >
            {actor}
          </button>
        ) : (
          <span>{actor}</span>
        )}
        <TimeText iso={entry.occurredAt} withDay />
      </p>
      {lines.length > 0 && (
        <dl className="space-y-1 text-sm">
          {(all ? lines : lines.slice(0, LINES_SHOWN)).map((line) => (
            <div key={line.field}>
              <dt className="font-semibold">{line.field}</dt>
              <dd className="text-muted">
                <span title={line.from}>{formatAuditValue(line.from)}</span>
                {' → '}
                <span title={line.to}>{formatAuditValue(line.to)}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      <div className="flex flex-wrap gap-2">
        {!all && lines.length > LINES_SHOWN && (
          <Button variant="ghost" onClick={() => setAll(true)}>
            Show all {lines.length}
          </Button>
        )}
        <Button
          variant="ghost"
          onClick={() => onFilter({ entityType: entry.entityType, entityId: entry.entityId })}
        >
          Only this
        </Button>
      </div>
    </Card>
  );
}
