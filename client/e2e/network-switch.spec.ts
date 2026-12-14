import { expect, test } from '@playwright/test';
import { mockApi, pageChunk, signIn } from './fixtures';

// A network switch (Wi-Fi to mobile data) cuts every request in flight at once (Chromium: ERR_NETWORK_CHANGED). Each
// test cuts one download the way a switch would and checks the app comes back without a dead end (the 2026-12-14
// network-switch analysis). The patterns match the dev server's source modules and the built app's chunks alike.
const ENTRY = /\/(src\/main\.tsx|assets\/index-[\w-]+\.js)(\?.*)?$/;
const ORDER_PAGE = pageChunk('Order');

test('the app reloads itself once when its code is cut off mid-download, and starts', async ({
  page,
}) => {
  await mockApi(page);
  let requests = 0;
  await page.route(ENTRY, (route) =>
    requests++ === 0 ? route.abort('internetdisconnected') : route.fallback(),
  );
  await page.goto('/s/cafe/menu');
  await expect(page.locator('main')).toBeVisible();
  await expect(page.locator('#root > .boot')).toHaveCount(0);
  expect(requests).toBe(2);
});

test('code that never arrives ends in Try again after one reload, never a loop', async ({
  page,
}) => {
  await mockApi(page);
  await page.route(ENTRY, (route) => route.abort('internetdisconnected'));
  // Page loads, not script requests: a browser may ask for the entry twice in one load (preload scan, then the module).
  let loads = 0;
  page.on('request', (request) => {
    if (request.resourceType() === 'document') loads += 1;
  });
  await page.goto('/s/cafe/menu');
  await expect(page.getByText("Food Pickup didn't load")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  // A phone's large-text setting: the message grows with the button (rem, as the app's own sizes), not stuck in px.
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  const fontSize = (selector: string) =>
    page.locator(selector).evaluate((element) => getComputedStyle(element).fontSize);
  expect(await fontSize('.boot-fail p')).toBe(await fontSize('.boot-fail button'));
  await page.waitForTimeout(3000);
  expect(loads).toBe(2);
});

// The app waits for boot.js (deferred ahead of its module), so a boot.js that stalls leaves no script to offer Try
// again: index.html shows its own by CSS after the slow limit (CodeRabbit on #282). CDP runs the CSS clock 100x.
test('a boot.js that never arrives still ends in Try again, from the page itself', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'speeds the CSS clock up through CDP');
  await mockApi(page);
  await page.route('**/boot.js', () => undefined); // held: never answered
  let loads = 0;
  page.on('request', (request) => {
    if (request.resourceType() === 'document') loads += 1;
  });
  await page.goto('/s/cafe/menu', { waitUntil: 'commit' });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Animation.enable');
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 100 });
  const tryAgain = page.getByRole('link', { name: 'Try again' });
  await expect(tryAgain).toBeVisible();
  await tryAgain.click();
  await expect.poll(() => loads).toBe(2);
});

// The Orders list starts the order page's download early (pageChunks.ts). A switch that cuts the download, and the
// tap's own try, must not end in "didn't load": the page reloads itself once (PageBoundary) and opens. Some Chromium
// versions keep a failed import for the page's life, so only a reload can load it there; this cuts every try until
// the page has reloaded, so the order opens only through that reload.
test('an order page download cut on the Orders list still opens when the order is tapped', async ({
  page,
}) => {
  await signIn(page, 'CUSTOMER');
  let loads = 0;
  page.on('request', (request) => {
    if (request.resourceType() === 'document') loads += 1;
  });
  let cut = 0;
  await page.route(ORDER_PAGE, (route) => {
    if (loads >= 2) return route.fallback();
    cut += 1;
    return route.abort('internetdisconnected');
  });
  await page.goto('/orders');
  await expect.poll(() => cut).toBeGreaterThanOrEqual(1);
  await page
    .getByRole('link', { name: /View Order/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: 'Receipt' })).toBeVisible();
  await expect(page.getByText("This page didn't load")).toHaveCount(0);
});

test('a first read cut off by a switch is tried again quietly: the menu shows, no error', async ({
  page,
}) => {
  await mockApi(page);
  let requests = 0;
  await page.route('**/api/stores/cafe/menu', (route) =>
    requests++ === 0 ? route.abort('internetdisconnected') : route.fallback(),
  );
  await page.goto('/s/cafe/menu');
  await expect(page.getByRole('button', { name: /^Add .+ to cart$/ }).first()).toBeVisible();
  await expect(page.getByText(/couldn.t reach the server/i)).toHaveCount(0);
  expect(requests).toBe(2);
});
