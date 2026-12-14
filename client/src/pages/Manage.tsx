import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, ReceiptText, Settings, Store as StoreIcon } from 'lucide-react';
import { Button, ButtonLink } from '../components/Button';
import { Card } from '../components/Card';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { cn } from '../lib/cn';
import { tr, useT } from '../lib/i18n';
import { Skeleton } from '../components/Skeleton';
import { OpenBranch } from '../features/manage/OpenBranch';
import {
  manageHome,
  shellTabs,
  storeHref,
  type PickerEntry,
  type ShellTab,
} from '../features/manage/manageRules';
import { useStoreEntries } from '../features/manage/useStoreEntries';
import type { User } from '../types/api';

const TILES: Record<ShellTab, { label: string; icon: typeof Settings }> = {
  board: { label: tr('Orders'), icon: ReceiptText },
  manage: { label: tr('Manage'), icon: Settings },
};

/** A store as a card: its name and role, then one big tile per page the account has there (board, Manage). */
function EntryLink({ entry, user }: { entry: PickerEntry; user: User }) {
  const t = useT();
  const tabs = shellTabs(user, entry);
  return (
    <Card padding="md">
      <h3 className="truncate font-semibold">{entry.name}</h3>
      {entry.note && <p className="text-caption text-muted">{t(entry.note)}</p>}
      <div className="mt-3 grid grid-cols-2 gap-3">
        {tabs.map((tab) => {
          const { label, icon: Icon } = TILES[tab];
          return (
            <Link
              key={tab}
              to={storeHref(entry.slug, tab, tab === 'manage' ? manageHome(entry.isTemplate) : '')}
              aria-label={`${t(label)}, ${entry.name}`}
              className={cn(
                'flex min-h-24 flex-col items-center justify-center gap-2 rounded-card bg-surface-2 font-semibold transition-[background-color,scale] hover:bg-line/60 active:scale-[0.98]',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                tabs.length === 1 && 'col-span-2',
              )}
            >
              <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-50 text-brand-600">
                <Icon className="h-5 w-5" aria-hidden />
              </span>
              {t(label)}
            </Link>
          );
        })}
      </div>
    </Card>
  );
}

/**
 * `/staff`: one list of every store the account works at, by brand. An owner sees each brand's template first, its
 * branches at every status, and "Open a branch"; a manager or staff member their stores; an admin the public ones.
 * Each store is a card of big tiles, even when there is only one: the Home tab shows this page.
 */
export function StaffStoresPage() {
  const t = useT();
  const { user, entries: rows, owner, admin, brands, stores } = useStoreEntries();
  const { isLoading, error, retry } = stores;
  const navigate = useNavigate();
  const [opening, setOpening] = useState<string | null>(null);
  const own = new Set(
    (brands.data ?? []).flatMap((b) => [b.template?.id, ...b.stores.map((s) => s.id)]),
  );
  const others = rows.filter((r) => !own.has(r.id));
  const otherGroups = [...new Set(others.map((r) => r.group))];

  if (
    !user ||
    (owner && brands.isLoading && !brands.data) ||
    (admin && isLoading && !stores.stores)
  )
    return (
      <div className="space-y-3 pt-4" aria-busy aria-label={t('Loading your stores')}>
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
        title={t('Unable to load your stores.')}
        message={failure.error.message}
        onRetry={failure.retry}
        unreachable={failure.error.isUnreachable}
      />
    );
  if (rows.length === 0 && !owner)
    return (
      <EmptyState
        icon={StoreIcon}
        title={t("You are not on a store's team.")}
        description={t('Ask a manager to invite you.')}
        action={
          <ButtonLink to="/" variant="secondary" fullWidth>
            {t('Browse stores')}
          </ButtonLink>
        }
      />
    );

  return (
    <div className="space-y-6 pt-4">
      {failure && (
        <ErrorState
          compact
          title={t('Showing saved stores')}
          message={t("We couldn't refresh them just now.")}
          retryLabel={t('Retry')}
          onRetry={failure.retry}
          unreachable={failure.error.isUnreachable}
        />
      )}
      {(brands.data ?? []).map((brand) => (
        <section key={brand.id} aria-label={brand.name}>
          <h2 className="mb-2 font-bold">{brand.name}</h2>
          {brand.stores.length === 0 && (
            <p className="mb-3 text-sm text-muted">
              {t(
                'No branches yet. Set up the menu in the brand template, then open your first branch.',
              )}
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
              {t('Open a branch')}
            </Button>
          )}
        </section>
      ))}
      {otherGroups.map((group) => (
        <section key={group ?? ''} aria-label={group ?? t('Your stores')}>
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
