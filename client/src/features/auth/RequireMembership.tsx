import type { ReactNode } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { useAuthStore } from './authStore';

/**
 * The order board's routes: anonymous -> login; someone with no store role, or none at this route's store
 * (`:storeSlug`), -> home. A brand owner holds the board at every branch with no membership: the board itself finds
 * the branch among the owner's brands, and sends them home when it is not one. The server decides again on every
 * call; this only keeps the wrong person off the screen.
 */
export function RequireMembership({ children }: { children: ReactNode }) {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const { storeSlug } = useParams();
  const location = useLocation();

  if (!token) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  // The switcher (no `:storeSlug`) opens for any signed-in account: with no store it says how to join one.
  // `memberships` may be missing from a profile saved by an older client.
  const allowed =
    !storeSlug ||
    (user?.memberships ?? []).some((m) => m.storeSlug === storeSlug) ||
    (user?.ownedBrands ?? []).length > 0 ||
    // An admin has no board: the board page sends them on to Manage (support: pause, audit).
    user?.role === 'ADMIN';
  if (!allowed) return <Navigate to="/" replace />;
  return <>{children}</>;
}
