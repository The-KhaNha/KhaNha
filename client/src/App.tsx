import { lazy, useEffect, useMemo, useRef } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { BottomNav } from './components/BottomNav';
import { CartButton } from './components/CartButton';
import { PageBoundary } from './components/PageBoundary';
import { TopBar } from './components/TopBar';
import { useAuthStore } from './features/auth/authStore';
import { RequireAuth } from './features/auth/RequireAuth';
import { RequireMembership } from './features/auth/RequireMembership';
import { RequireRole } from './features/auth/RequireRole';
import { storeHref } from './features/manage/manageRules';
import { MenuRedirect } from './features/stores/MenuRedirect';
import { CartBar } from './features/cart/CartBar';
import { selectCount, useCartStore } from './features/cart/cartStore';
import { OutdatedBanner } from './features/version/OutdatedBanner';
import { documentTitle, getShellConfig } from './appShell';
import { cn } from './lib/cn';
import { hostRedirect } from './lib/hosts';
import { runtimeEnv } from './lib/runtimeEnv';
import { setSamplePercent } from './lib/errorReporter';
import { useConfig } from './features/config/useConfig';
import { CartPage } from './pages/Cart';
import { HomePage } from './pages/Home';
import { StoreListPage } from './pages/StoreList';
import { MenuPage } from './pages/Menu';
import { NotFoundPage } from './pages/NotFound';
import { OrderPage } from './pages/Order';
import { OrdersPage } from './pages/Orders';
import { ProfilePage } from './pages/Profile';

// Split out of the first download: the screens a customer does not need to browse and fill a cart (see CLAUDE.md §2b).
const CheckoutPage = lazy(() =>
  import('./pages/Checkout').then((m) => ({ default: m.CheckoutPage })),
);
const OrderSuccessPage = lazy(() =>
  import('./pages/OrderSuccess').then((m) => ({ default: m.OrderSuccessPage })),
);
const LoginPage = lazy(() => import('./pages/Login').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() =>
  import('./pages/Register').then((m) => ({ default: m.RegisterPage })),
);
const NotificationsPage = lazy(() =>
  import('./pages/Notifications').then((m) => ({ default: m.NotificationsPage })),
);
const AdminPage = lazy(() => import('./pages/Admin').then((m) => ({ default: m.AdminPage })));
const JoinPage = lazy(() => import('./pages/Join').then((m) => ({ default: m.JoinPage })));
const ManageStorePage = lazy(() =>
  import('./pages/ManageStore').then((m) => ({ default: m.ManageStorePage })),
);
// The counter screen is a TV's page: it never needs the customer app, so it stays out of the first download.
const DisplayPage = lazy(() => import('./pages/Display').then((m) => ({ default: m.DisplayPage })));
const StaffDashboardPage = lazy(() =>
  import('./pages/StaffDashboard').then((m) => ({ default: m.StaffDashboardPage })),
);
const StaffStoresPage = lazy(() =>
  import('./pages/Manage').then((m) => ({ default: m.StaffStoresPage })),
);

/** An old `/manage/:storeSlug/<tab>` bookmark: the same tab under the staff shell, query and fragment kept. */
function ManageRedirect() {
  const { storeSlug = '', '*': tail = '' } = useParams();
  const { search, hash } = useLocation();
  return <Navigate to={storeHref(storeSlug, 'manage', tail) + search + hash} replace />;
}

const WIDTH_CLASS = { default: 'max-w-md md:max-w-lg', wide: 'max-w-md md:max-w-2xl' } as const;

/**
 * With the three hosts set (lib/hosts.ts), a path of another section leaves for its host before anything renders, and
 * the root of `staff.` and `admin.` opens their section.
 */
function HostGate() {
  const location = useLocation();
  const { host, protocol } = window.location;
  const target = hostRedirect({ ...location, host, protocol }, runtimeEnv.hosts);
  const leaves = target !== null && !target.startsWith('/');
  useEffect(() => {
    if (leaves) window.location.replace(target);
  }, [leaves, target]);
  if (target === null) return <AppShell />;
  return leaves ? null : <Navigate to={target} replace />;
}

function AppShell() {
  const { pathname } = useLocation();
  const config = getShellConfig(pathname);
  const cartCount = useCartStore(selectCount);
  const showCartBar = config.cartBar && cartCount > 0;
  const widthClass = WIDTH_CLASS[config.width ?? 'default'];
  const pageRef = useRef<HTMLDivElement>(null);
  const firstPage = useRef(true);

  // Every navigation: the tab title follows the page, the view starts at the top, and (after the first page) keyboard
  // focus moves to the new page too, so the next Tab reaches its first control instead of carrying on from where the
  // old page's link was. The live region below says the page's name, which a title change alone never announces.
  useEffect(() => {
    document.title = documentTitle(config.title);
    window.scrollTo(0, 0);
    if (firstPage.current) {
      firstPage.current = false;
      return;
    }
    pageRef.current?.focus({ preventScroll: true });
  }, [pathname, config.title]);

  // Built once per page, not on every shell render: the shell re-renders when the cart count changes (the cart bar),
  // and a fresh element here would re-render the whole page with it, every food card on a 500-item menu per Add tap
  // (menuRenders.test.tsx). Navigation still reaches <Routes> through the router's context.
  const routes = useMemo(
    () => (
      <div ref={pageRef} tabIndex={-1} className="focus:outline-none">
        <p aria-live="polite" className="sr-only">
          {config.title}
        </p>
        <PageBoundary key={pathname}>
          <Routes>
            <Route path="/" element={<StoreListPage />} />
            <Route path="/s/:storeSlug" element={<HomePage />} />
            <Route path="/s/:storeSlug/menu" element={<MenuPage />} />
            <Route path="/menu" element={<MenuRedirect />} />
            <Route path="/cart" element={<CartPage />} />
            <Route
              path="/checkout"
              element={
                <RequireAuth>
                  <CheckoutPage />
                </RequireAuth>
              }
            />
            <Route
              path="/orders"
              element={
                <RequireAuth>
                  <OrdersPage />
                </RequireAuth>
              }
            />
            <Route
              path="/orders/:id"
              element={
                <RequireAuth>
                  <OrderPage />
                </RequireAuth>
              }
            />
            <Route
              path="/orders/:id/success"
              element={
                <RequireAuth>
                  <OrderSuccessPage />
                </RequireAuth>
              }
            />
            <Route
              path="/notifications"
              element={
                <RequireAuth>
                  <NotificationsPage />
                </RequireAuth>
              }
            />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/join" element={<JoinPage />} />
            <Route path="/join/owner" element={<JoinPage kind="owner" />} />
            <Route
              path="/staff"
              element={
                <RequireMembership>
                  <StaffStoresPage />
                </RequireMembership>
              }
            />
            <Route
              path="/staff/:storeSlug"
              element={
                <RequireMembership>
                  <StaffDashboardPage />
                </RequireMembership>
              }
            />
            <Route
              path="/staff/:storeSlug/manage/*"
              element={
                <RequireAuth>
                  <ManageStorePage />
                </RequireAuth>
              }
            />
            <Route path="/manage" element={<Navigate to="/staff" replace />} />
            <Route path="/manage/:storeSlug/*" element={<ManageRedirect />} />
            <Route
              path="/admin"
              element={
                <RequireRole role="ADMIN">
                  <AdminPage />
                </RequireRole>
              }
            />
            <Route path="/display/:storeSlug" element={<DisplayPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </PageBoundary>
      </div>
    ),
    [pathname, config.title],
  );

  if (config.layout === 'full') return routes;

  return (
    <div className="flex min-h-dvh flex-col">
      {config.topBar && (
        <TopBar
          {...config.topBar}
          widthClass={widthClass}
          right={config.cartButton ? <CartButton tone={config.topBar.tone} /> : undefined}
        />
      )}
      <main
        className={cn(
          'mx-auto w-full flex-1 px-4',
          widthClass,
          // The cart bar hides on a short screen (CartBar), so only the bottom nav needs clearing there.
          showCartBar
            ? 'pb-[calc(10rem+env(safe-area-inset-bottom))] short:pb-[calc(6rem+env(safe-area-inset-bottom))]'
            : config.bottomNav
              ? 'pb-[calc(6rem+env(safe-area-inset-bottom))]'
              : 'pb-8',
        )}
      >
        {routes}
      </main>
      {showCartBar && <CartBar widthClass={widthClass} />}
      {config.bottomNav && <BottomNav />}
    </div>
  );
}

/**
 * In its own silent app boundary: a config that crashes the read is logged and reported but renders nothing (it has no
 * UI of its own, and the shell below still works), and a shell crash cannot take the reporting setting down with it.
 * If it crashes, setSamplePercent never runs and reports stay buffered, unsent: the safe side of a 0% sample.
 */
function ClientErrorSampling() {
  const {
    clientErrors: { samplePercent },
    serverVersion,
  } = useConfig();
  useEffect(() => {
    // Buffer startup crashes until the server's setting is known; the fallback must not bypass a 0% sample.
    if (serverVersion !== 'unknown') setSamplePercent(samplePercent);
  }, [samplePercent, serverVersion]);
  return null;
}

export default function App() {
  useEffect(() => {
    void useAuthStore.getState().hydrate();
  }, []);

  return (
    <>
      <PageBoundary scope="app" silent>
        <ClientErrorSampling />
      </PageBoundary>
      <PageBoundary scope="app">
        <BrowserRouter>
          <OutdatedBanner />
          <HostGate />
        </BrowserRouter>
      </PageBoundary>
    </>
  );
}
