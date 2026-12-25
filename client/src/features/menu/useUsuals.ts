import { useResource } from '../../lib/useResource';
import { fetchUsuals } from '../../services/usuals';
import type { Usual } from '../../types/api';
import { useAuthStore } from '../auth/authStore';
import { useConfig } from '../config/useConfig';

const NONE: Usual[] = [];

/**
 * The signed-in customer's usuals at a store, only while the `usuals` flag is on. Never persisted: it is one
 * person's. The key carries who, and an answer is shown only while the account it names is the one signed in: a
 * session that changes under a mounted menu (the token first, the profile after) never shows one account's items to
 * another, not even for the render before the key moves on. A failed load leaves the rail out: the menu below is
 * complete without it.
 */
export function useUsuals(storeId: string | undefined) {
  const userId = useAuthStore((s) => s.user?.id);
  const on = useConfig().features.usuals === true;
  const enabled = on && Boolean(userId && storeId);
  const { data, isLoading } = useResource(() => fetchUsuals(storeId ?? ''), {
    key: `usuals:${userId}:${storeId}`,
    enabled,
  });
  // `active`: the menu gives this customer the usuals slot (their usuals, else Popular, in one place).
  return {
    usuals: (enabled && userId && data?.userId === userId && data.items) || NONE,
    isLoading: enabled && isLoading,
    active: enabled,
  };
}
