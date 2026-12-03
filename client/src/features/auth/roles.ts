import type { User } from '../../types/api';

type Account = Pick<User, 'role' | 'memberships' | 'ownedBrands'>;

/**
 * Where an account lands after signing in (and where /login and /register send someone already signed in): an admin to
 * /admin, anyone who owns a brand or works a store to /staff (the selector, or straight in with one store), everyone else
 * to the store list.
 */
export function homeFor(user: Account): string {
  if (user.role === 'ADMIN') return '/admin';
  if ((user.ownedBrands ?? []).length > 0 || worksAStore(user)) return '/staff';
  return '/';
}

/** Store roles are memberships; the profile role says nothing about them. */
export function worksAStore(user: Pick<User, 'memberships'>): boolean {
  return (user.memberships ?? []).length > 0;
}
