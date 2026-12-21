import { useNavigate, useSearchParams } from 'react-router-dom';
import type { User } from '../../types/api';
import { homeOnHost } from '../../lib/hosts';
import { runtimeEnv } from '../../lib/runtimeEnv';
import { homeFor } from './roles';

/** The account's home (homeFor), kept on this host: the other hosts keep their own sign-in (lib/hosts.ts). */
export function homeHere(user: User): string {
  return homeOnHost(homeFor(user), window.location.host, runtimeEnv.hosts);
}

/**
 * `next` when it stays inside the app (a path, never `//host`), otherwise null. Parsed as the browser will: it strips tabs
 * and newlines and reads `\` as `/`, so `/\t/evil.example` would otherwise leave the origin.
 */
export function safeNext(next: string | null | undefined): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//')) return null;
  try {
    return new URL(next, window.location.origin).origin === window.location.origin ? next : null;
  } catch {
    return null;
  }
}

/**
 * After login/register: back to ?next (where the person was going, e.g. /join with an invite) when it stays inside the
 * app, for every account; otherwise to the account's own home on this host (homeHere).
 */
export function useAuthRedirect() {
  const navigate = useNavigate();
  const [params] = useSearchParams();

  return function redirectAfterAuth(user: User) {
    navigate(safeNext(params.get('next')) ?? homeHere(user), { replace: true });
  };
}
