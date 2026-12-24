import { useRef, useState } from 'react';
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

// Stable, so a row takes focus once, when the ref is first attached.
const takeFocus = (row: HTMLLIElement | null) => row?.focus();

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

  const set = (changes: Filters, replace = false) => {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    // A date is typed part by part, each part a change: replaced, so Back does not walk through them.
    setParams(next, { replace });
  };
  // A filter button goes with the list it was in (or with "Clear filters" itself), so focus moves to the results,
  // which stay. The fields above keep their own focus.
  const results = useRef<HTMLDivElement>(null);
  const narrow = (changes: Filters) => {
    set(changes);
    results.current?.focus();
  };

  return (
    <section aria-label="Audit log" className="space-y-4">
      {/* A date field's own width would otherwise hold its column past a 360px screen at large text. */}
      <div className="grid gap-3 *:min-w-0 sm:grid-cols-2">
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
          max={filters.to}
          onChange={(event) => set({ from: event.target.value }, true)}
        />
        <Input
          label="To"
          type="date"
          value={filters.to ?? ''}
          min={filters.from}
          onChange={(event) => set({ to: event.target.value }, true)}
        />
      </div>
      {filters.entityId && (
        <p className="text-sm text-muted wrap-anywhere">Only record {filters.entityId}</p>
      )}
      {Object.keys(filters).length > 0 && (
        <Button
          variant="ghost"
          onClick={() => {
            setParams({});
            results.current?.focus();
          }}
        >
          Clear filters
        </Button>
      )}
      {/* Keyed by the filters: a change starts over, and a page still loading for the old ones lands nowhere. */}
      <div
        ref={results}
        role="region"
        aria-label="Matching changes"
        tabIndex={-1}
        className="space-y-4"
      >
        <Entries key={JSON.stringify(filters)} filters={filters} onFilter={narrow} />
      </div>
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
  const [focusId, setFocusId] = useState<number | null>(null);
  useMfaRecheck(error ?? (moreError instanceof ApiError ? moreError : null));

  if (error?.code === 'MFA_REQUIRED') return null;

  // The URL holds the actor's id only; the rows they made carry the name.
  const actorName = data?.entries.find((entry) => entry.actorId === filters.actorId)?.actorName;
  const actorLine = filters.actorId && (
    <p className="text-sm text-muted wrap-anywhere">
      Only changes by {actorName ?? filters.actorId}
    </p>
  );

  async function loadMore(before: number) {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchAdminAudit({ ...query, before });
      mutate((shown) => ({
        entries: [...shown.entries, ...page.entries],
        nextCursor: page.nextCursor,
      }));
      // "Load more" goes with the last page: focus moves to what it loaded, not to <body>.
      if (page.nextCursor === null) setFocusId(page.entries[0]?.id ?? null);
    } catch (err) {
      setMoreError(err);
    } finally {
      setLoadingMore(false);
    }
  }

  const cursor = data?.nextCursor ?? null;
  return (
    <>
      {actorLine}
      {isLoading ? (
        <div aria-busy aria-label="Loading the audit log" className="space-y-3">
          <Skeleton className="h-28 w-full rounded-card" />
          <Skeleton className="h-28 w-full rounded-card" />
        </div>
      ) : error || !data ? (
        <ErrorState
          compact
          unreachable={error?.isUnreachable}
          title="The audit log didn't load"
          message={error?.message}
          onRetry={reload}
        />
      ) : data.entries.length === 0 ? (
        <EmptyState icon={History} tone="neutral" title="Nothing recorded for these filters" />
      ) : (
        <ul className="space-y-3">
          {data.entries.map((entry) => (
            <li key={entry.id} ref={entry.id === focusId ? takeFocus : undefined} tabIndex={-1}>
              <Entry entry={entry} onFilter={onFilter} />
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
    </>
  );
}

function Entry({ entry, onFilter }: { entry: AdminAuditEntry; onFilter: (f: Filters) => void }) {
  const [all, setAll] = useState(false);
  const lines = changeLines(entry.changes);
  const actor = entry.actorName ?? entry.actorType;
  const { actorId, entityType, entityId } = entry;
  // A collapsed row hides lines past the third and the end of a long value; one control shows both.
  const long = lines.some((l) => [l.from, l.to].some((v) => formatAuditValue(v) !== v));
  const show = (value: string) => (all ? value : formatAuditValue(value));
  // A uuid is cut to its first block; a key (a feature flag's) is its own short name.
  const shortId = entityId.length === 36 ? entityId.slice(0, 8) : entityId;

  return (
    <Card className="space-y-2 wrap-anywhere">
      <h2 className="font-bold">{entry.action}</h2>
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
        {actorId ? (
          <button
            type="button"
            aria-label={`Only changes by ${actor}`}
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
                <span>{show(line.from)}</span>
                {' → '}
                <span>{show(line.to)}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      <div className="flex flex-wrap gap-2">
        {(long || lines.length > LINES_SHOWN) && (
          // Stays once pressed, so keyboard focus has somewhere to stay.
          <Button variant="ghost" onClick={() => setAll(!all)}>
            {all
              ? 'Show less'
              : lines.length > LINES_SHOWN
                ? `Show all ${lines.length}`
                : 'Show full values'}
          </Button>
        )}
        <Button
          variant="ghost"
          aria-label={`Only this ${entityTypeName(entityType).toLowerCase()} ${shortId}`}
          onClick={() => onFilter({ entityType, entityId })}
        >
          Only this
        </Button>
      </div>
    </Card>
  );
}
