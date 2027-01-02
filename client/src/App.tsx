import { lazy, useEffect, useMemo, useRef } from 'react';
import {
  BrowserRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useParams,
} from 'react-router-dom';
import { UserRound } from 'lucide-react';
import { BottomNav } from './components/BottomNav';
import { CartButton } from './components/CartButton';
import { LangGate } from './components/LangGate';
import { LangSwitch } from './components/LangSwitch';
import { PageBoundary } from './components/PageBoundary';
import { TopBar } from './components/TopBar';
import { useAuthStore } from './features/auth/authStore';
import { RequireAuth } from './features/auth/RequireAuth';
import { RequireMembership } from './features/auth/RequireMembership';
import { RequireRole } from './features/auth/RequireRole';
import { CartBar } from './features/cart/CartBar';
import { selectCount, useCartStore } from './features/cart/cartStore';
import { OutdatedBanner } from './features/version/OutdatedBanner';
import { documentTitle, getShellConfig } from './appShell';
import { cn } from './lib/cn';
import { LangContext, translate, useEffectiveLang } from './lib/i18n';
import { useMediaQuery } from './lib/useMediaQuery';
import { ADMIN_HOME } from './features/admin/adminRules';
import { currentSection, hostRedirect, sectionHome, sectionOfPath } from './lib/hosts';
import { runtimeEnv } from './lib/runtimeEnv';
import { orderPage } from './pageChunks';
import { setSamplePercent } from './lib/errorReporter';
import { useConfig } from './features/config/useConfig';
import { CartPage } from './pages/Cart';
import { HomePage } from './pages/Home';
import { StoreListPage } from './pages/StoreList';
import { MenuPage } from './pages/Menu';
import { NotFoundPage } from './pages/NotFound';
import { OrdersPage } from './pages/Orders';
import { ProfilePage } from './pages/Profile';

// Split out of the first download: the screens a customer does not need to browse and fill a cart (see CLAUDE.md §2b).
// Lazy: not needed to browse and fill a cart, and eager it carried the push and timeline code into every first load
// (the 2026-12-09 bundle investigation; perf-budget.json `lazyPages` and scripts/ci/check-bundle.mjs hold it lazy).
// Through lazyPage, not lazy(): the Orders list starts it, and once loaded it renders without React's 300 ms fallback
// floor. Profile stays eager: its tab is on every screen, and a lazy one cost ~300 ms per first tap (2026-12-14 A/B).
const OrderPage = orderPage.Page;
const CheckoutPage = lazy(() =>
  import('./pages/Checkout').then((m) => ({ default: m.CheckoutPage })),
);
const LoginPage = lazy(() => import('./pages/Login').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() =>
  import('./pages/Register').then((m) => ({ default: m.RegisterPage })),
);
const ForgotPasswordPage = lazy(() =>
  import('./pages/ForgotPassword').then((m) => ({ default: m.ForgotPasswordPage })),
);
const AuthCallbackPage = lazy(() =>
  import('./pages/AuthCallback').then((m) => ({ default: m.AuthCallbackPage })),
);
const NotificationsPage = lazy(() =>
  import('./pages/Notifications').then((m) => ({ default: m.NotificationsPage })),
);
const PoliciesPage = lazy(() =>
  import('./pages/Policies').then((m) => ({ default: m.PoliciesPage })),
);
const LegalPage = lazy(() => import('./pages/Legal').then((m) => ({ default: m.LegalPage })));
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
const StaffChatsPage = lazy(() =>
  import('./pages/StaffChats').then((m) => ({ default: m.StaffChatsPage })),
);
const StaffStoresPage = lazy(() =>
  import('./pages/Manage').then((m) => ({ default: m.StaffStoresPage })),
);

const WIDTH_CLASS = {
  default: 'max-w-md md:max-w-lg',
  wide: 'max-w-md md:max-w-2xl',
  console: 'max-w-md md:max-w-2xl lg:max-w-5xl',
} as const;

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
  // The staff pages are the translated ones: their top bar, tabs and tab title follow the saved language with them.
  const { lang } = useEffectiveLang(pathname.startsWith('/staff'));
  const config = getShellConfig(pathname);
  // The query pages/Admin.tsx calls DESKTOP (importing it would pull that lazy page into the first load).
  const desktop = useMediaQuery('(min-width: 64rem)');
  const section = currentSection(pathname, window.location, runtimeEnv.hosts);
  const customer = section === 'customer';
  const cartCount = useCartStore(selectCount);
  const showCartBar = customer && config.cartBar && cartCount > 0;
  // Admin moves between its sections through its own list: no tabs, and no room kept for them.
  const showNav = config.bottomNav && section !== 'admin';
  const widthClass = WIDTH_CLASS[config.width ?? 'default'];
  const pageRef = useRef<HTMLDivElement>(null);
  const firstPage = useRef(true);

  // Every navigation: the tab title follows the page, the view starts at the top, and (after the first page) keyboard
  // focus moves to the new page too, so the next Tab reaches its first control instead of carrying on from where the
  // old page's link was. The live region below says the page's name, which a title change alone never announces.
  useEffect(() => {
    window.scrollTo(0, 0);
    if (firstPage.current) {
      firstPage.current = false;
      return;
    }
    pageRef.current?.focus({ preventScroll: true });
  }, [pathname, config.title]);

  // On its own so that a language switch changes the title without scrolling the page or moving focus (the effect above).
  useEffect(() => {
    document.title = documentTitle(translate(lang, config.title));
  }, [config.title, lang]);

  // Built once per page, not on every shell render: the shell re-renders when the cart count changes (the cart bar),
  // and a fresh element here would re-render the whole page with it, every food card on a 500-item menu per Add tap
  // (menuRenders.test.tsx). Navigation still reaches <Routes> through the router's context.
  const routes = useMemo(
    () => (
      <div ref={pageRef} tabIndex={-1} className="focus:outline-none">
        <p aria-live="polite" className="sr-only">
          {translate(lang, config.title)}
        </p>
        {/* The admin console keeps one boundary for all its sections (it holds their shared settings read and puts a
            boundary around each section itself), so a switch between sections does not remount it. */}
        <PageBoundary
          key={
            pathname === '/admin' || pathname.startsWith('/admin/')
              ? '/admin'
              : // The chats page too: opening a chat must not remount it (its list, pages and scroll).
                pathname.replace(/^(\/staff\/[^/]+\/chats)\/.*/, '$1')
          }
        >
          <Routes>
            <Route path="/" element={<StoreListPage />} />
            <Route path="/s/:storeSlug" element={<HomePage />} />
            <Route path="/s/:storeSlug/menu" element={<MenuPage />} />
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
            {/* The old success screen's address (P5 PR 12): the order page now shows the order from payment on. Kept, so a
                link or a tab from before still lands somewhere (no client major). */}
            <Route path="/orders/:id/success" element={<OrderSuccessRedirect />} />
            <Route
              path="/notifications"
              element={
                <RequireAuth>
                  <NotificationsPage />
                </RequireAuth>
              }
            />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/policies" element={<PoliciesPage />} />
            <Route path="/legal/terms" element={<LegalPage name="terms" />} />
            <Route path="/legal/privacy" element={<LegalPage name="privacy" />} />
            {/* The addresses a payment provider's KYC reviewer looks for (P4 PR 01); /policies already holds both. */}
            <Route path="/legal/refunds" element={<Navigate to="/policies" replace />} />
            <Route path="/legal/contact" element={<Navigate to="/policies" replace />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/auth/callback" element={<AuthCallbackPage />} />
            <Route path="/join" element={<JoinPage />} />
            <Route path="/join/owner" element={<JoinPage kind="owner" />} />
            <Route
              path="/staff"
              element={
                <RequireMembership>
                  <LangGate>
                    <StaffStoresPage />
                  </LangGate>
                </RequireMembership>
              }
            />
            <Route
              path="/staff/:storeSlug"
              element={
                <RequireMembership>
                  <LangGate>
                    <StaffDashboardPage />
                  </LangGate>
                </RequireMembership>
              }
            />
            {['/staff/:storeSlug/chats', '/staff/:storeSlug/chats/:chatId'].map((path) => (
              <Route
                key={path}
                path={path}
                element={
                  <RequireMembership>
                    <LangGate>
                      <StaffChatsPage />
                    </LangGate>
                  </RequireMembership>
                }
              />
            ))}
            <Route
              path="/staff/:storeSlug/manage/*"
              element={
                <RequireAuth>
                  <LangGate>
                    <ManageStorePage />
                  </LangGate>
                </RequireAuth>
              }
            />
            <Route
              path="/admin/*"
              element={
                <RequireRole role="ADMIN" fallback={<NotFoundPage />}>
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
    [pathname, config.title, lang],
  );

  // A full-screen page has no shell around it, but a failure that replaces its own gate (the board's chunk failed) still
  // reads the language from here.
  if (config.layout === 'full')
    return (
      <LangContext.Provider value={lang}>
        <div lang={lang === 'hi' ? 'hi' : undefined} className="contents">
          {routes}
        </div>
      </LangContext.Provider>
    );

  // Staff and admin never see the cart; their right slot is the profile. A back target on a customer path ("/") would
  // jump to the customer host, so it becomes the section's own home. On a desktop the admin hub redirects to
  // Complaints, so a section's Back would loop: it goes to Profile instead.
  const backTo =
    desktop && config.topBar?.backTo === ADMIN_HOME ? '/profile' : config.topBar?.backTo;
  const topBar = config.topBar && {
    ...config.topBar,
    backTo:
      !customer && backTo && sectionOfPath(backTo) === 'customer' ? sectionHome(section) : backTo,
  };
  const right = customer ? (
    config.cartButton ? (
      <CartButton tone={config.topBar?.tone} />
    ) : undefined
  ) : pathname === '/profile' ? undefined : (
    <>
      {/* Only where a page is translated (the staff pages): elsewhere a switch would change nothing. */}
      {pathname.startsWith('/staff') && <LangSwitch />}
      <Link
        to="/profile"
        aria-label={translate(lang, 'Profile')}
        className="grid h-11 w-11 place-items-center rounded-full transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        <UserRound className="h-6 w-6" aria-hidden />
      </Link>
    </>
  );

  return (
    <LangContext.Provider value={lang}>
      <div lang={lang === 'hi' ? 'hi' : undefined} className="flex min-h-dvh flex-col">
        {topBar && <TopBar {...topBar} widthClass={widthClass} right={right} />}
        <main
          className={cn(
            'mx-auto w-full flex-1 px-4',
            widthClass,
            // The cart bar hides on a short screen (CartBar), so only the bottom nav needs clearing there.
            showCartBar
              ? 'pb-[calc(10rem+env(safe-area-inset-bottom))] short:pb-[calc(6rem+env(safe-area-inset-bottom))]'
              : showNav
                ? 'pb-[calc(6rem+env(safe-area-inset-bottom))]'
                : 'pb-8',
          )}
        >
          {routes}
        </main>
        {showCartBar && <CartBar widthClass={widthClass} />}
        {showNav && <BottomNav section={section} />}
      </div>
    </LangContext.Provider>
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

/** /orders/:id/success → /orders/:id. */
function OrderSuccessRedirect() {
  const { id = '' } = useParams<{ id: string }>();
  return <Navigate to={`/orders/${encodeURIComponent(id)}`} replace />;
}
