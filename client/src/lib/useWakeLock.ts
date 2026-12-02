import { useEffect } from 'react';

/**
 * Keeps the screen on while `active` and the tab is visible: a pickup card dimming while it is held up to a scanner
 * is the failure this prevents. Where the Screen Wake Lock API is missing or refuses (low battery, a background tab),
 * nothing happens: the card still works. The browser drops the lock when the tab hides, so it is asked for again
 * on return and released on unmount.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;

    const acquire = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock
        .request('screen')
        .then((sentinel) => {
          if (stopped) void sentinel.release().catch(() => {});
          else {
            // An overlapping request (tab hid and showed again) must not orphan the earlier sentinel.
            void lock?.release().catch(() => {});
            lock = sentinel;
          }
        })
        .catch(() => {});
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}
