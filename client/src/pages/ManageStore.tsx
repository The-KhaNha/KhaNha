import type { ReactNode } from 'react';
import { Navigate, NavLink, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { ExternalLink, Hourglass } from 'lucide-react';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { Skeleton } from '../components/Skeleton';
import { useAuthStore } from '../features/auth/authStore';
import { GoLive } from '../features/manage/GoLive';
import {
  MANAGE_TABS,
  TEMPLATE_TABS,
  canEditCosts,
  canEditMenu,
  canEditPolicy,
  canEditSettings,
  canManage,
  canPublish,
  manageHome,
  ownStoreId,
  storeHref,
} from '../features/manage/manageRules';
import { StaffShellNav } from '../features/manage/StaffShellNav';
import { useManagedStore, useMyBrands } from '../features/manage/useManage';
import { useStoreByRef, useStores } from '../features/stores/useStores';
import { cn } from '../lib/cn';
import { absoluteHref } from '../lib/hosts';
import { useT } from '../lib/i18n';
import { dropPersisted } from '../lib/useResource';
import { runtimeEnv } from '../lib/runtimeEnv';
import { ManagePolicyTab } from './ManagePolicy';
import { ManageSettingsTab } from './ManageSettings';
import { ManageTeamTab } from './ManageTeam';
import { NotFoundPage } from './NotFound';
import { ManageHoursPage } from './ManageHours';
import { ManageMenuTab } from './ManageMenu';
import { DeleteBranchZone, ManageProfileTab } from './ManageProfile';
import { ManageComplaintsTab } from './ManageComplaints';
import { ManageReviewsTab } from './ManageReviews';
import { ManageStockTab } from './ManageStock';
import { ManageCostsTab } from './ManageCosts';
import { ManagePreOrdersTab } from './ManagePreOrders';
import { ManageBannerTab } from './ManageBanner';

const ComingNext = () => {
  const t = useT();
  return (
    <EmptyState
      icon={Hourglass}
      tone="neutral"
      title={t('Coming next')}
      description={t("This part of the store's management is on its way.")}
    />
  );
};

const Loading = () => {
  const t = useT();
  return (
    <div className="pt-4" aria-busy aria-label={t('Loading the store')}>
      <Skeleton className="h-24" />
    </div>
  );
};

/**
 * `/staff/:storeSlug/manage/*`: the tabs, for a store the account manages. The owner's and a manager's own stores are read
 * through the manage route at any status (a DRAFT branch, the template); an admin reads the public store. Anyone else
 * gets the not-found page.
 */
export function ManageStorePage() {
  const t = useT();
  const { storeSlug = '' } = useParams();
  const user = useAuthStore((s) => s.user);
  const owner = !!user && user.ownedBrands.length > 0;
  const brands = useMyBrands(owner);
  const ownId = user ? ownStoreId(user, brands.data, storeSlug) : null;
  const brandsPending = owner && !brands.data && !brands.error;
  const managed = useManagedStore(ownId);
  const adminView = !!user && user.role === 'ADMIN' && !ownId && !brandsPending;
  const pub = useStoreByRef(storeSlug, undefined, adminView);
  const { retry: reloadStores } = useStores();
  const navigate = useNavigate();

  if (!user || brandsPending) return <Loading />;
  if (!ownId && !adminView) {
    if (brands.error)
      return (
        <ErrorState
          compact
          title={t('Unable to load your stores.')}
          message={brands.error.message}
          onRetry={brands.reload}
          unreachable={brands.error.isUnreachable}
        />
      );
    return <NotFoundPage />;
  }

  const source = ownId
    ? managed
    : { data: pub.store, isLoading: pub.isLoading, error: pub.error, reload: pub.retry };
  if (source.error?.status === 404) return <NotFoundPage />;
  if (!source.data && source.isLoading) return <Loading />;

  const view = managed.data
    ? { ...managed.data.store, brand: managed.data.brand }
    : pub.store
      ? { ...pub.store, isTemplate: false, status: 'ACTIVE' as const }
      : null;
  if (!view)
    return (
      <ErrorState
        compact
        title={t('Unable to load the store.')}
        message={source.error?.message}
        onRetry={source.reload}
        unreachable={source.error?.isUnreachable}
      />
    );
  if (!ownId && !canManage(user, view)) return <NotFoundPage />;

  // Every write here can change what the store shows, its checklist, and the lists that name it.
  const refresh = () => {
    // The saved public copy too (`store:<slug>`, `store:<id>`), or this browser shows the old store until it refreshes.
    dropPersisted(`store:${view.slug}`);
    dropPersisted(`store:${view.id}`);
    if (ownId) managed.reload();
    else pub.retry();
    if (owner) brands.reload();
    reloadStores();
  };

  // A deleted branch has left Manage: back to the store list, which shows it as deleted.
  const deleted = () => {
    dropPersisted(`store:${view.slug}`);
    dropPersisted(`store:${view.id}`);
    // The list's reload below dies with this page: the saved list must not show the deleted branch meanwhile.
    dropPersisted('stores');
    if (owner) brands.reload();
    reloadStores();
    navigate('/staff', { replace: true });
  };

  const allowed = (path: string) =>
    (!view.isTemplate || TEMPLATE_TABS.includes(path)) &&
    // `complaints.decide`, `reviews.manage`, `preorders.manage` and `announcements.manage` are the same two roles as `settings.edit`.
    (!['settings', 'team', 'complaints', 'reviews', 'pre-orders', 'banner'].includes(path) ||
      canEditSettings(user, view)) &&
    (path !== 'policy' || canEditPolicy(user, view)) &&
    (path !== 'costs' || canEditCosts(user, view)) &&
    ((path !== 'stock' && path !== 'profile') || canEditMenu(user, view));
  const tabs = MANAGE_TABS.filter((tab) => allowed(tab.path));
  const elements: Record<string, ReactNode> = {
    menu: <ManageMenuTab store={view} onChanged={refresh} />,
    stock: <ManageStockTab store={view} />,
    costs: <ManageCostsTab store={view} />,
    profile: managed.data && (
      <>
        <ManageProfileTab store={managed.data.store} onSaved={refresh} />
        {!view.isTemplate && canPublish(user, view.brand.id) && (
          <DeleteBranchZone store={managed.data.store} email={user.email} onDeleted={deleted} />
        )}
      </>
    ),
    hours: <ManageHoursPage store={view} onChanged={refresh} />,
    settings: <ManageSettingsTab storeId={view.id} />,
    policy: <ManagePolicyTab store={view} />,
    team: <ManageTeamTab store={view} user={user} />,
    complaints: <ManageComplaintsTab store={view} />,
    reviews: <ManageReviewsTab store={view} />,
    'pre-orders': <ManagePreOrdersTab store={view} />,
    banner: <ManageBannerTab store={view} />,
  };

  return (
    <div className="pt-2">
      <StaffShellNav slug={view.slug} active="manage" brands={brands} />
      {source.error && (
        <ErrorState
          compact
          className="mb-3"
          title={t('Showing the saved store')}
          message={t("We couldn't refresh it just now.")}
          retryLabel={t('Retry')}
          onRetry={source.reload}
          unreachable={source.error.isUnreachable}
        />
      )}
      <h1 className="text-xl font-extrabold">
        {view.isTemplate ? t('{brand}: brand template', { brand: view.brand.name }) : view.name}
      </h1>
      {!view.isTemplate && view.status === 'ACTIVE' && (
        // What customers see, on the customer host and in a new tab, so Manage stays open beside it.
        <a
          href={absoluteHref(`/s/${view.slug}`, window.location, runtimeEnv.hosts)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-control text-caption font-semibold text-brand-600 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          {t('View store page')}
          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
      )}
      {view.isTemplate && (
        <p className="text-caption text-muted">
          {t('New branches start as a copy of this menu, profile and settings.')}
        </p>
      )}
      {managed.data && !view.isTemplate && canPublish(user, view.brand.id) && (
        <GoLive store={managed.data.store} missing={managed.data.missing} onChanged={refresh} />
      )}
      {/* Wraps at large text sizes: the tabs no longer fit one row of a phone at 200%. */}
      <nav aria-label={t('Manage')} className="mt-3 flex flex-wrap gap-1 border-b border-line/70">
        {tabs.map(({ path, label }) => (
          <NavLink
            key={path}
            to={storeHref(view.slug, 'manage', path)}
            data-testid="journey-manage-tab"
            className={({ isActive }) =>
              cn(
                'grid min-h-11 flex-auto place-items-center whitespace-nowrap border-b-2 px-3 text-sm font-semibold',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus',
                isActive ? 'border-brand-600 text-brand-600' : 'border-transparent text-muted',
              )
            }
          >
            {t(label)}
          </NavLink>
        ))}
      </nav>
      <Routes>
        <Route index element={<Navigate to={manageHome(!!view.isTemplate)} replace />} />
        {tabs.map(({ path }) => (
          <Route key={path} path={path} element={elements[path] ?? <ComingNext />} />
        ))}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </div>
  );
}
