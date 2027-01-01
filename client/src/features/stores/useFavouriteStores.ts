import { useRef, useState } from 'react';
import { useResource } from '../../lib/useResource';
import {
  addFavouriteStore,
  fetchFavouriteStores,
  removeFavouriteStore,
} from '../../services/favourites';
import { ApiError } from '../../services/api';
import { useAuthStore } from '../auth/authStore';
import { useConfig } from '../config/useConfig';

const NONE: string[] = [];

/**
 * The signed-in customer's My restaurants, only while the `discovery` flag is on. Never persisted: it is one person's.
 * The key and the answer carry who, so a changed session never shows one account's list to another. A failed load
 * leaves the list empty; the next heart tap asks again.
 */
export function useFavouriteStores() {
  const userId = useAuthStore((s) => s.user?.id);
  const on = useConfig().features.discovery === true;
  const active = on && Boolean(userId);
  const { data, isLoading, error, reload, mutate } = useResource(
    async () => ({ userId, ...(await fetchFavouriteStores()) }),
    { key: `favourite-stores:${userId}`, enabled: active },
  );
  const mine = active && data?.userId === userId ? data : null;
  // A set of ids in flight, not a boolean: each store's heart waits only for its own call.
  const pending = useRef(new Set<string>());
  // Held here, not in the button: a card that moves between sections is drawn anew.
  const [errors, setErrors] = useState<Record<string, string>>({});

  /** Adds or removes at once, then asks the server; a refusal puts the old value back. Resolves to its message. */
  async function toggle(storeId: string): Promise<string | null> {
    const id = `${userId}:${storeId}`;
    const say = (message: string) => setErrors((held) => ({ ...held, [id]: message }));
    if (!mine) {
      if (!error) return null;
      reload();
      say(error.message);
      return error.message;
    }
    if (pending.current.has(id)) return null;
    pending.current.add(id);
    const at = mine.storeIds.indexOf(storeId);
    const place = (index: number) =>
      mutate((held) => {
        if (held.userId !== userId) return held;
        const storeIds = held.storeIds.filter((other) => other !== storeId);
        if (index >= 0) storeIds.splice(index, 0, storeId);
        return { ...held, storeIds };
      });
    say('');
    place(at >= 0 ? -1 : 0);
    try {
      await (at >= 0 ? removeFavouriteStore : addFavouriteStore)(storeId);
      return null;
    } catch (err) {
      place(at);
      const message = err instanceof ApiError ? err.message : 'Something went wrong.';
      say(message);
      return message;
    } finally {
      pending.current.delete(id);
    }
  }

  return {
    /** The flag: hearts are shown to everyone while it is on, signed in or not. */
    on,
    signedIn: Boolean(userId),
    loaded: mine !== null,
    isLoading: active && isLoading,
    storeIds: mine?.storeIds ?? NONE,
    suggestedStoreIds: mine?.suggestedStoreIds ?? NONE,
    errorOf: (storeId: string) => errors[`${userId}:${storeId}`] ?? '',
    toggle,
  };
}

export type Favourites = ReturnType<typeof useFavouriteStores>;
