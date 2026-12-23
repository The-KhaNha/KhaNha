/**
 * The release that renamed the old prefix to `khanha_` (PR 329) left browsers holding values under the old keys: state in
 * flight that must survive the deploy (a checkout's idempotency key, so a rebuilt cart replays its attempt instead of
 * placing a second one; the push subscription id that turning push off deletes; a Google sign-in's destination; the
 * idle sign-out's timestamp; the cart) and personal data that sign-out must still clear (the profile, the drafts).
 * Before any store reads storage, each old key's value moves to its new key, unless the new one is already set, and the
 * old key is removed; old cached responses are dropped (refetched under the new prefix). main.tsx imports this module
 * first. Remove it once no browser can still hold the old keys.
 */
const OLD = 'fp_';
const NEW = 'khanha_';

export function moveLegacyStorage(storages: Storage[]): void {
  for (const storage of storages) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key?.startsWith(OLD)) keys.push(key);
      }
      for (const key of keys) {
        const value = storage.getItem(key);
        const renamed = NEW + key.slice(OLD.length);
        if (value !== null && !key.startsWith(`${OLD}cache:`) && storage.getItem(renamed) === null)
          storage.setItem(renamed, value);
        storage.removeItem(key);
      }
    } catch {
      // Storage blocked (private mode) or full: nothing was stored under the old keys either, or the move waits a load.
    }
  }
}

// At import, before the stores that read these keys are created (main.tsx imports this first).
if (typeof window !== 'undefined') {
  const storages: Storage[] = [];
  try {
    storages.push(window.localStorage, window.sessionStorage);
  } catch {
    // Storage access itself can throw (blocked cookies): nothing to move.
  }
  moveLegacyStorage(storages);
}
