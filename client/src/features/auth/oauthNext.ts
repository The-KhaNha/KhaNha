import { logger } from '../../lib/logger';
import { safeNext } from './useAuthRedirect';

/**
 * Where a Google sign-in returns to: the `next` the sign-in page would have used, kept in this tab's sessionStorage
 * across the trip to Google (the callback URL is fixed, so it cannot carry it). A path, no personal data.
 */
export const OAUTH_NEXT_KEY = 'khanha_oauth_next';

export function stashOAuthNext(next: string | null): void {
  try {
    const path = safeNext(next);
    if (path) sessionStorage.setItem(OAUTH_NEXT_KEY, path);
    else sessionStorage.removeItem(OAUTH_NEXT_KEY);
  } catch (err) {
    // Private mode: the sign-in still works and lands on the account's home.
    logger.debug('OAuth next storage unavailable', { err });
  }
}

/** The stashed path, checked again (storage is writable by anything on the origin), and forgotten. */
export function takeOAuthNext(): string | null {
  try {
    const next = sessionStorage.getItem(OAUTH_NEXT_KEY);
    sessionStorage.removeItem(OAUTH_NEXT_KEY);
    const path = safeNext(next);
    // The URL parser drops tabs/newlines, so `/\t/host` becomes `//host`; replaceState would throw on it.
    if (!path || new URL(path, window.location.origin).origin !== window.location.origin)
      return null;
    return path;
  } catch {
    return null;
  }
}
