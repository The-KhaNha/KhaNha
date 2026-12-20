/**
 * Leaves the app for another page by a full navigation (a payment provider's page, P5.3): the router cannot follow a
 * page the app does not serve. One place, so a test can stand in for the browser's navigation.
 */
export function leavePage(url: string): void {
  window.location.assign(url);
}
