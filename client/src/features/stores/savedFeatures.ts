import { logger } from '../../lib/logger';

/**
 * The last good `GET /api/stores/:storeId/features` answer per store, kept on this device so the staff board has
 * its flags when that read fails (useStoreFeatures). The answer is evaluated per caller, so it is user-specific:
 * `clearSavedFeatures` runs when a session starts or ends (features/auth/authStore.ts), and the key is classified in
 * lib/storageKeys.test.ts. Never `useResource({ persist })`, which is for public data.
 */
export const SAVED_FEATURES_KEY = 'khanha_store_features';

type Features = Record<string, boolean>;

function readAll(): Record<string, Features> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SAVED_FEATURES_KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, Features] =>
          typeof entry[1] === 'object' &&
          entry[1] !== null &&
          Object.values(entry[1]).every((v) => typeof v === 'boolean'),
      ),
    );
  } catch {
    return {};
  }
}

export function readSavedFeatures(storeId: string | undefined): Features | null {
  return storeId === undefined ? null : (readAll()[storeId] ?? null);
}

export function saveFeatures(storeId: string, features: Features): void {
  try {
    localStorage.setItem(SAVED_FEATURES_KEY, JSON.stringify({ ...readAll(), [storeId]: features }));
  } catch (err) {
    // Private mode or a full quota: the board still works, it just has no copy to fall back on.
    logger.debug('Saved features storage unavailable', { err });
  }
}

export function clearSavedFeatures(): void {
  try {
    localStorage.removeItem(SAVED_FEATURES_KEY);
  } catch (err) {
    logger.debug('Saved features storage unavailable', { err });
  }
}
