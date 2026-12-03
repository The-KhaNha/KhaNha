import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ChevronRight, Plus, Store as StoreIcon } from 'lucide-react';
import { Button, ButtonLink } from '../components/Button';
import { Card } from '../components/Card';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { Skeleton } from '../components/Skeleton';
import { OpenBranch } from '../features/manage/OpenBranch';
import { shellTabs, storeHref, type PickerEntry } from '../features/manage/manageRules';
import { useStoreEntries } from '../features/manage/useStoreEntries';
import type { User } from '../types/api';

/** Where a row opens: its first tab (the board, or Manage for a template or an admin with no role there). */
const entryHref = (user: User, e: PickerEntry) =>
  storeHref(e.slug, shellTabs(user, e)[0] ?? 'board');

function EntryLink({ entry, user }: { entry: PickerEntry; user: User }) {
  return (
    <Card padding="none">
      <Link
        to={entryHref(user, entry)}
        className="flex min-h-14 items-center justify-between gap-3 rounded-card px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        <span className="min-w-0">
          <span className="block truncate font-semibold">{entry.name}</span>
          {entry.note && <span className="block text-caption text-muted">{entry.note}</span>}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
      </Link>
    </Card>
  );
}

/**
 * `/staff`: one list of every store the account works at, by brand. An owner sees each brand's template first, its
 * branches at every status, and "Open a branch"; a manager or staff member their stores; an admin the public ones.
 * One store and nothing to open: straight to it.
 */
export function StaffStoresPage() {
  const { user, entries: rows, owner, admin, brands, stores } = useStoreEntries();
  const { isLoading, error, retry, updatedAt } = stores;
  const navigate = useNavigate();
  const [opening, setOpening] = useState<string | null>(null);
  const own = new Set(
    (brands.data ?? []).flatMap((b) => [b.template?.id, ...b.stores.map((s) => s.id)]),
  );
  const others = rows.filter((r) => !own.has(r.id));
  const otherGroups = [...new Set(others.map((r) => r.group))];

  // An admin's list is the public one: only a fresh answer may decide (a saved list must not decide who manages what).
  if (!owner && rows.length === 1 && (!admin || updatedAt !== null))
    return <Navigate to={entryHref(user!, rows[0]!)} replace />;

  if (
    !user ||
    (owner && brands.isLoading && !brands.data) ||
    (admin && isLoading && !stores.stores)
  )
    return (
      <div className="space-y-3 pt-4" aria-busy aria-label="Loading your stores">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    );
  const failure =
    owner && brands.error
      ? { error: brands.error, retry: brands.reload }
      : admin && error
        ? { error, retry }
        : null;
  if (failure && rows.length === 0)
    return (
      <ErrorState
        compact
        title="Unable to load your stores."
        message={failure.error.message}
        onRetry={failure.retry}
        unreachable={failure.error.isUnreachable}
      />
    );
  if (rows.length === 0 && !owner)
    return (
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
    );

  return (
    <div className="space-y-6 pt-4">
      {failure && (
        <ErrorState
          compact
          title="Showing saved stores"
          message="We couldn't refresh them just now."
          retryLabel="Retry"
          onRetry={failure.retry}
          unreachable={failure.error.isUnreachable}
        />
      )}
      {(brands.data ?? []).map((brand) => (
        <section key={brand.id} aria-label={brand.name}>
          <h2 className="mb-2 font-bold">{brand.name}</h2>
          {brand.stores.length === 0 && (
            <p className="mb-3 text-sm text-muted">
              No branches yet. Set up the menu in the brand template, then open your first branch.
            </p>
          )}
          <ul className="space-y-3">
            {rows
              .filter((r) => r.id === brand.template?.id || brand.stores.some((s) => s.id === r.id))
              .map((entry) => (
                <li key={entry.id}>
                  <EntryLink entry={entry} user={user} />
                </li>
              ))}
          </ul>
          {opening === brand.id ? (
            <OpenBranch
              brandId={brand.id}
              onCancel={() => setOpening(null)}
              onOpened={(store) => {
                brands.reload();
                navigate(storeHref(store.slug, 'manage', 'profile'));
              }}
            />
          ) : (
            <Button
              variant="secondary"
              className="mt-3"
              iconLeft={<Plus className="h-4 w-4" aria-hidden />}
              onClick={() => setOpening(brand.id)}
            >
              Open a branch
            </Button>
          )}
        </section>
      ))}
      {otherGroups.map((group) => (
        <section key={group ?? ''} aria-label={group ?? 'Your stores'}>
          {group && <h2 className="mb-2 font-bold">{group}</h2>}
          <ul className="space-y-3">
            {others
              .filter((r) => r.group === group)
              .map((entry) => (
                <li key={entry.id}>
                  <EntryLink entry={entry} user={user} />
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
