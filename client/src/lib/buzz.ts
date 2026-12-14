/**
 * A short vibration, only once the person has tapped the page. Chrome refuses navigator.vibrate before any tap on the
 * frame and logs a console error each time (the order page buzzes when an order turns READY, the board when one is
 * placed: both can fire on a page that was only loaded or reloaded; the 2026-12-04 audit). A browser without
 * navigator.userActivation keeps the buzz, and one without vibrate does nothing.
 */
export function buzz(pattern: number | number[]): void {
  if (navigator.userActivation?.hasBeenActive === false) return;
  navigator.vibrate?.(pattern);
}
