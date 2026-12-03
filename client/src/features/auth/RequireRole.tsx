import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { Role } from '../../types/api';
import { useAuthStore } from './authStore';

/** One role's routes (the admin dashboard): anonymous -> login, anyone else -> `fallback`, where they are. */
export function RequireRole({
  role,
  fallback,
  children,
}: {
  role: Role;
  fallback: ReactNode;
  children: ReactNode;
}) {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const location = useLocation();

  if (!token) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  // Never a redirect home: on the admin host `/` opens /admin again, and the two redirects loop to a blank page.
  if (user?.role !== role) return <>{fallback}</>;
  return <>{children}</>;
}
