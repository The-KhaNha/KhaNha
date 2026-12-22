/** Leaves the app for another site (a WhatsApp chat): a module of its own so tests can stand in for it. */
export function leaveApp(url: string): void {
  window.location.assign(url);
}
