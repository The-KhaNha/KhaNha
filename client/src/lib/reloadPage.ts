/** Reloads the page. A module of its own so tests can mock it: `window.location` cannot be redefined in a VM pool. */
export function reloadPage(): void {
  window.location.reload();
}

/**
 * sessionStorage: when the app last reloaded itself to recover a download that failed. A network switch (Wi-Fi to
 * mobile data) cuts every request in flight, and Chromium keeps a failed module import for the page's life, so one
 * reload is what loads it again (the 2026-12-14 network-switch analysis). `public/boot.js`, which runs before the app,
 * reads and writes the same key and window (`reloadPage.test.ts` holds them equal).
 */
export const AUTO_RELOAD_KEY = 'khanha_auto_reload';
/** One automatic reload in this window: a download that fails every time shows its message instead of looping. */
export const AUTO_RELOAD_WINDOW_MS = 30000;
/**
 * How long a failed download waits, on the loading frame, before that reload. WebKit cancels a page's downloads the
 * moment a new navigation starts, which looks exactly like a cut chunk, and `beforeunload` does not reliably come first:
 * reloading at once dragged the person back to the page they were leaving. A page being left is replaced before the
 * wait ends, and a real network switch gets a moment to settle.
 */
export const RECOVERY_DELAY_MS = 1500;

/**
 * When the page was last seen being left: no automatic reload within the window after it. `beforeunload` and `pagehide`
 * do not reliably come before WebKit cancels the page's downloads, so this is the quick check and RECOVERY_DELAY_MS the
 * guarantee. `pageshow` clears it for a page the back-forward cache brings back. A time, not a flag: a "Leave site?"
 * prompt (lib/useLeaveWarning.ts) answered with Stay fires beforeunload and nothing after it, and a flag would have
 * stopped every automatic reload for the tab's life (code review, 2026-12-14).
 */
let leftAt = -Infinity;
const markLeaving = () => {
  leftAt = Date.now();
};
window.addEventListener('beforeunload', markLeaving);
window.addEventListener('pagehide', markLeaving);
window.addEventListener('pageshow', () => {
  leftAt = -Infinity;
});

/**
 * Whether the page is being left now (see `leftAt`). Reads only. The `online` reloads ask this, not `mayAutoReload`: that
 * one also refuses offline and inside the window of an earlier automatic reload, and a reconnect is the reload the
 * waiting message promises. A reload while a navigation is in progress would replace it and keep the person here.
 */
export function isLeavingPage(now = Date.now()): boolean {
  return now - leftAt < AUTO_RELOAD_WINDOW_MS;
}

/**
 * Whether the app may reload by itself now: online, not being left, and no automatic reload in the window. Reads only.
 * Storage that cannot be read counts as "no": without a record, nothing would stop a reload loop.
 */
export function mayAutoReload(now = Date.now()): boolean {
  if (isLeavingPage(now) || !navigator.onLine) return false;
  try {
    const last = Number(sessionStorage.getItem(AUTO_RELOAD_KEY) ?? 0);
    return !(now - last < AUTO_RELOAD_WINDOW_MS);
  } catch {
    return false;
  }
}

/** Reloads once to recover a failed download, after recording it; false (and nothing happens) when it may not. */
export function reloadToRecover(reload: () => void = reloadPage, now = Date.now()): boolean {
  if (!mayAutoReload(now)) return false;
  try {
    sessionStorage.setItem(AUTO_RELOAD_KEY, String(now));
  } catch {
    return false;
  }
  reload();
  return true;
}
