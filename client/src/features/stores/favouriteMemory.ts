import { logger } from '../../lib/logger';

/**
 * What the device remembers of one person's My restaurants: how many the home page drew (so its space is held from the
 * first paint) and which suggestions were answered. No names or ids of the list itself. `clearFavouriteMemory` runs
 * when a session starts or ends (features/auth/authStore.ts); the keys are classified in lib/storageKeys.test.ts.
 */
const COUNT_KEY = 'khanha_favourite_count';
const ANSWERED_KEY = 'khanha_favourite_answered';

function attempt<T>(action: () => T, fallback: T): T {
  try {
    return action();
  } catch (err) {
    // Private mode or a full quota: the list still works, it just moves the page once or asks again.
    logger.debug('Favourite memory unavailable', { err });
    return fallback;
  }
}

export const readFavouriteCount = (): number =>
  attempt(() => Math.max(0, Math.floor(Number(localStorage.getItem(COUNT_KEY)) || 0)), 0);

export const rememberFavouriteCount = (count: number): void =>
  attempt(() => localStorage.setItem(COUNT_KEY, String(count)), undefined);

export const answeredSuggestions = (): string[] =>
  attempt(() => {
    const parsed: unknown = JSON.parse(localStorage.getItem(ANSWERED_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
  }, []);

export const rememberAnsweredSuggestion = (storeId: string): void =>
  attempt(
    () => localStorage.setItem(ANSWERED_KEY, JSON.stringify([...answeredSuggestions(), storeId])),
    undefined,
  );

export const clearFavouriteMemory = (): void =>
  attempt(() => {
    localStorage.removeItem(COUNT_KEY);
    localStorage.removeItem(ANSWERED_KEY);
  }, undefined);
