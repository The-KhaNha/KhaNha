import { useCallback, useEffect, useRef, useState } from 'react';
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
/** Every mounted list's re-read: each holds its own copy, so a saved change is passed on to the others. */
const mounted = new Set<() => void>();

/**
 * The signed-in customer's My restaurants, only while the `discovery` flag is on. Never persisted: it is one person's.
 * The key and the answer carry who, so a changed session never shows one account's list to another. A failed load
 * leaves the list empty and sets `loadError`; `retry` or the next heart tap asks again.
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
  const outdated = useRef(false);
  // Waits for this list's own calls: an answer read before they are saved would undo them on screen.
  const refresh = useCallback(() => {
    if (pending.current.size) outdated.current = true;
    else reload();
  }, [reload]);
  useEffect(() => {
    mounted.add(refresh);
    return () => void mounted.delete(refresh);
  }, [refresh]);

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
    // A refused removal goes back by its neighbours, not its index: other changes may have moved them since.
    const after = at >= 0 ? mine.storeIds.slice(at + 1) : [];
    const place = (keep: boolean) =>
      mutate((held) => {
        if (held.userId !== userId) return held;
        const storeIds = held.storeIds.filter((other) => other !== storeId);
        if (keep) {
          const next = after.find((other) => storeIds.includes(other));
          const end = at >= 0 ? storeIds.length : 0;
          storeIds.splice(next ? storeIds.indexOf(next) : end, 0, storeId);
        }
        return { ...held, storeIds };
      });
    say('');
    place(at < 0);
    try {
      await (at >= 0 ? removeFavouriteStore : addFavouriteStore)(storeId);
      for (const other of mounted) if (other !== refresh) other();
      return null;
    } catch (err) {
      place(at >= 0);
      const message = err instanceof ApiError ? err.message : 'Something went wrong.';
      say(message);
      return message;
    } finally {
      pending.current.delete(id);
      if (!pending.current.size && outdated.current) {
        outdated.current = false;
        reload();
      }
    }
  }

  return {
    /** The flag: hearts are shown to everyone while it is on, signed in or not. */
    on,
    signedIn: Boolean(userId),
    loaded: mine !== null,
    isLoading: active && isLoading,
    /** Why the list could not be read, while there is none to show. */
    loadError: active && !mine ? error : null,
    retry: reload,
    storeIds: mine?.storeIds ?? NONE,
    suggestedStoreIds: mine?.suggestedStoreIds ?? NONE,
    errorOf: (storeId: string) => errors[`${userId}:${storeId}`] ?? '',
    toggle,
  };
}

/** What a heart needs; the load failure is the page's to show. */
export type Favourites = Omit<ReturnType<typeof useFavouriteStores>, 'loadError' | 'retry'>;
