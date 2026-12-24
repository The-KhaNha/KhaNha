import { useResource } from '../../lib/useResource';
import { fetchUsuals } from '../../services/usuals';
import type { Usual } from '../../types/api';
import { useAuthStore } from '../auth/authStore';
import { useConfig } from '../config/useConfig';

const NONE: Usual[] = [];

/**
 * The signed-in customer's usuals at a store, only while the `usuals` flag is on. Never persisted: it is one
 * person's, and the key carries who, so another account never sees it. A failed load leaves the rail out: the menu
 * below is complete without it.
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
    usuals: (enabled && data?.items) || NONE,
    isLoading: enabled && isLoading,
    active: enabled,
  };
}
