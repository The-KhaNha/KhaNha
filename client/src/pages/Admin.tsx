import {
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type LazyExoticComponent,
} from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorState } from '../components/ErrorState';
import { PageBoundary } from '../components/PageBoundary';
import { AdminGateContext } from '../features/admin/adminGate';
import { AdminNav } from '../features/admin/AdminNav';
import {
  ADMIN_HOME,
  ADMIN_SECTIONS,
  adminHref,
  type AdminSectionPath,
} from '../features/admin/adminRules';
import { SecondFactor } from '../features/admin/SecondFactor';
import { useSiteSettings } from '../features/admin/useSiteSettings';
import { useEscalatedComplaints } from '../features/complaints/useComplaints';
import { useMediaQuery } from '../lib/useMediaQuery';
import { NotFoundPage } from './NotFound';

const AdminHubPage = lazy(() =>
  import('./admin/AdminHub').then((m) => ({ default: m.AdminHubPage })),
);

const AdminStoreViewPage = lazy(() =>
  import('./admin/AdminStoreView').then((m) => ({ default: m.AdminStoreViewPage })),
);

const AdminSettingGroupPage = lazy(() =>
  import('./admin/AdminSettings').then((m) => ({ default: m.AdminSettingGroupPage })),
);

// One chunk per section: opening one never downloads the others, and none reaches the customer app.
const SECTION_PAGES: Record<AdminSectionPath, LazyExoticComponent<ComponentType>> = {
  complaints: lazy(() =>
    import('./admin/AdminComplaints').then((m) => ({ default: m.AdminComplaintsPage })),
  ),
  reviews: lazy(() =>
    import('./admin/AdminReviews').then((m) => ({ default: m.AdminReviewsPage })),
  ),
  restaurants: lazy(() =>
    import('./admin/AdminRestaurants').then((m) => ({ default: m.AdminRestaurantsPage })),
  ),
  stores: lazy(() => import('./admin/AdminStores').then((m) => ({ default: m.AdminStoresPage }))),
  whatsapp: lazy(() =>
    import('./admin/AdminWhatsApp').then((m) => ({ default: m.AdminWhatsAppPage })),
  ),
  flags: lazy(() => import('./admin/AdminFlags').then((m) => ({ default: m.AdminFlagsPage }))),
  notices: lazy(() =>
    import('./admin/AdminNotices').then((m) => ({ default: m.AdminNoticesPage })),
  ),
  settings: lazy(() =>
    import('./admin/AdminSettings').then((m) => ({ default: m.AdminSettingsPage })),
  ),
  audit: lazy(() => import('./admin/AdminAudit').then((m) => ({ default: m.AdminAuditPage }))),
};

/** Tailwind's `lg`: from here the section list stays beside the section instead of being a page of its own. */
const DESKTOP = '(min-width: 64rem)';

/**
 * `/admin/*`, the site admin's console (the developer/operator, not a restaurant). It holds what every section shares:
 * the second-factor gate and the one site-settings read that doubles as its check, the hub's open-complaints read, the
 * desktop rail, and a boundary per section so switching sections keeps the console (and both reads) mounted.
 */
export function AdminPage() {
  const site = useSiteSettings();
  const openComplaints = useEscalatedComplaints('open');
  const { reload: reloadOpen, updatedAt: openReadAt, error: openError } = openComplaints;
  const { pathname } = useLocation();
  const desktop = useMediaQuery(DESKTOP);
  const { retry } = site;
  // Where a section last asked for a recheck: if that read fails for another reason, the section has nothing to show.
  const [askedAt, setAskedAt] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const recheck = useCallback(() => {
    setAskedAt(pathname);
    retry();
  }, [pathname, retry]);
  // The settings pages show this read's error themselves.
  const recheckFailed =
    askedAt === pathname && !pathname.startsWith('/admin/settings') ? site.error : null;

  // Arriving at the hub or Complaints from another console page reads the queue again: it may have changed meanwhile.
  // A first load (or the desktop's redirect to Complaints) is no arrival, and a read still out is never restarted.
  const from = useRef(pathname);
  const rereading = useRef(false);
  // It settles with a new time or a new error. Apart, because reload() clearing the old error settles nothing.
  useEffect(() => {
    rereading.current = false;
  }, [openReadAt]);
  useEffect(() => {
    if (openError) rereading.current = false;
  }, [openError]);
  useEffect(() => {
    const arrived = from.current !== pathname;
    from.current = pathname;
    const shows = pathname === ADMIN_HOME || pathname === adminHref('complaints');
    if (arrived && shows && openReadAt && !rereading.current) {
      rereading.current = true;
      reloadOpen();
    }
  }, [pathname, openReadAt, reloadOpen]);

  // The settings read is the check: the API refuses every admin route until this sign-in has a TOTP code. The
  // sections unmount meanwhile, so each reads afresh once the code is in.
  if (site.error?.code === 'MFA_REQUIRED')
    return (
      <div className="pt-4 animate-fade-up">
        <SecondFactor
          onVerified={() => {
            retry();
            // Held here, so it does not remount with the sections: its refusal would otherwise stay.
            openComplaints.reload();
          }}
        />
      </div>
    );

  return (
    <AdminGateContext.Provider value={{ recheck, site, openComplaints }}>
      <div className="pt-4 animate-fade-up lg:grid lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start lg:gap-6">
        {desktop && (
          <aside
            aria-label="Admin sections"
            className="sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto overscroll-contain"
          >
            {/* Its own scroll: the rail is taller than a laptop's window, and scrolling the page to reach its lower
                sections scrolled the open section away too. top-20 (5rem) plus a 1rem gap at the bottom. */}
            <AdminNav variant="rail" />
          </aside>
        )}
        <div className="min-w-0">
          {recheckFailed && (
            <ErrorState
              compact
              className="mb-4"
              title="Couldn't check your sign-in"
              message={recheckFailed.message}
              unreachable={recheckFailed.isUnreachable}
              code={recheckFailed.code}
              onRetry={() => {
                retry();
                openComplaints.reload();
                // Remounts the section, so it reads its own data again.
                setAttempt((n) => n + 1);
              }}
            />
          )}
          <PageBoundary key={`${pathname}:${attempt}`}>
            <Routes>
              {/* A desktop has the rail for a hub, so its home opens the first queue. */}
              <Route
                index
                element={desktop ? <Navigate to="complaints" replace /> : <AdminHubPage />}
              />
              {ADMIN_SECTIONS.map(({ path }) => {
                const Page = SECTION_PAGES[path];
                return <Route key={path} path={path} element={<Page />} />;
              })}
              <Route path="settings/:group" element={<AdminSettingGroupPage />} />
              <Route path="stores/:storeId" element={<AdminStoreViewPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </PageBoundary>
        </div>
      </div>
    </AdminGateContext.Provider>
  );
}
