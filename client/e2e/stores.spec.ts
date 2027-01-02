import { expect, test } from '@playwright/test';
import { config, menu, mockApi, seedCart, signIn, store, summary } from './fixtures';

test.beforeEach(async ({ page }) => mockApi(page));

test('a cart from one store is replaced by an add from another, after a confirmation', async ({
  page,
}) => {
  const bistro = { ...store, id: 's2', slug: 'bistro', name: 'Bistro' };
  const bistroMenu = { ...menu, store: bistro };
  await page.route('**/api/stores/bistro', (route) => route.fulfill({ json: { store: bistro } }));
  await page.route('**/api/stores/bistro/menu', (route) => route.fulfill({ json: bistroMenu }));
  await seedCart(page); // a cart at Campus Cafe
  await page.goto('/s/bistro/menu');
  await page
    .getByRole('button', { name: /^Add .+ to cart$/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Replace with Bistro' }).click();
  // Read in place: a reload would run seedCart again.
  const saved = await page.evaluate(() => localStorage.getItem('khanha_cart'));
  expect(saved).toContain('"storeName":"Bistro"');
  expect(saved).not.toContain('Campus Cafe');
});

test('staff of one store never reach, or ask for, the orders of another', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  await signIn(page, 'STAFF'); // a member of Campus Cafe only
  await page.goto('/staff/bistro');
  await expect(page).not.toHaveURL(/\/staff/);
  expect(asked.filter((p) => p.startsWith('/api/') && p.includes('/orders'))).toEqual([]);
});

test('search narrows the home page with no request, and still does offline', async ({ page }) => {
  const names = ['Café Nila', 'Bistro', 'Canteen', 'Dosa Corner', 'Juice Bar', 'Roll House'];
  const stores = names.map((name, i) => summary({ ...store, id: `s${i}`, slug: `s${i}`, name }));
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { ...config, features: { ...config.features, discovery: true } } }),
  );
  await page.route('**/api/stores', (route) => route.fulfill({ json: { stores } }));
  await page.goto('/');
  const box = page.getByRole('searchbox', { name: 'Search restaurants' });
  await expect(box).toBeVisible();
  const asked: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/')) asked.push(r.url());
  });
  await box.pressSequentially('cafe nila');
  await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Café Nila']);
  expect(asked).toEqual([]);
  // A routed request is fulfilled even when offline, so the mocks above would hide one.
  await page.route('**/api/**', (route) => route.abort());
  await page.context().setOffline(true);
  await box.fill('dosa');
  await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Dosa Corner']);
  expect(asked).toEqual([]);
});

test('a heart keeps a store in My restaurants, first on the home page after a reload', async ({
  page,
}) => {
  const stores = ['Bistro', 'Canteen'].map((name, i) =>
    summary({ ...store, id: `s${i}`, slug: `s${i}`, name }),
  );
  const kept: string[] = [];
  await signIn(page, 'CUSTOMER');
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { ...config, features: { ...config.features, discovery: true } } }),
  );
  await page.route('**/api/stores', (route) => route.fulfill({ json: { stores } }));
  await page.route('**/api/me/favourite-stores', (route) =>
    route.fulfill({ json: { storeIds: kept, suggestedStoreIds: [] } }),
  );
  await page.route('**/api/me/favourite-stores/*', (route) => {
    kept.push(new URL(route.request().url()).pathname.split('/').pop()!);
    return route.fulfill({ status: 204 });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Add Canteen to My restaurants' }).click();
  await expect(
    page.getByRole('button', { name: 'Remove Canteen from My restaurants' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'My restaurants' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Canteen', 'Bistro']);
});

// P12.2's promise (ADR-014): the device ranks the public list itself; the position is in no request and no storage.
test('Use my location ranks nearby cafés on the device, and the position goes nowhere', async ({
  page,
  context,
}) => {
  // Just under 12.97/77.6, so truncating and rounding give different digits; the check below looks for both.
  const here = { latitude: 12.96996, longitude: 77.59996 };
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(here);
  // Cafés north of here, about 111 m per 0.001 degree; published to four decimals, as the API does. Slightly east,
  // so no café coordinate is itself a rounding of the position.
  const at = (id: string, name: string, north: number, area: string) => ({
    ...summary({ ...store, id, slug: id, name, area }),
    location: {
      lat: +(here.latitude + north).toFixed(4),
      lng: +(here.longitude + 0.002).toFixed(4),
    },
  });
  const stores = [at('far', 'Far Cafe', 0.03, 'North'), at('near', 'Near Cafe', 0.004, 'South')];
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { ...config, features: { ...config.features, discovery: true } } }),
  );
  await page.route('**/api/stores', (route) => route.fulfill({ json: { stores } }));
  const sent: string[] = [];
  page.on('request', (r) =>
    sent.push(`${r.url()} ${JSON.stringify(r.headers())} ${r.postData() ?? ''}`),
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Use my location' }).click();
  const near = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Near you' }) });
  await expect(near.getByRole('heading', { level: 3 })).toHaveText(['Near Cafe', 'Far Cafe']);
  await expect(page.getByText(/^\d00 m away$/)).toBeVisible();
  // Either number at 1 to 6 decimals, truncated or rounded. Whole numbers only: a café's 12.974 is not 12.9.
  const secret = new Set<string>();
  for (const value of [here.latitude, here.longitude]) {
    for (let places = 1; places <= 6; places++) {
      const rounded = value.toFixed(places);
      const truncated = value.toFixed(8).slice(0, places - 8);
      for (const text of [rounded, truncated]) secret.add(text).add(String(Number(text)));
    }
  }
  // A bare integer (13) would match unrelated numbers.
  const leaks = (text: string) =>
    (text.replace(/%[\da-f]{2}/gi, ' ').match(/\d+\.\d+/g) ?? []).filter((n) => secret.has(n));
  expect(sent.filter((line) => leaks(line).length)).toEqual([]);
  const saved = await page.evaluate(
    () => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }),
  );
  expect(leaks(saved)).toEqual([]);
});

test('a denied location leaves the list by area', async ({ page, context }) => {
  await context.clearPermissions();
  const stores = [
    {
      ...summary({ ...store, id: 'a', slug: 'a', name: 'Pinned Cafe', area: 'North' }),
      location: { lat: 12.97, lng: 77.59 },
    },
    summary({ ...store, id: 'b', slug: 'b', name: 'Other Cafe', area: 'South' }),
  ];
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { ...config, features: { ...config.features, discovery: true } } }),
  );
  await page.route('**/api/stores', (route) => route.fulfill({ json: { stores } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Use my location' }).click();
  await expect(page.getByText(/allow location for this site/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'North' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Near you' })).toHaveCount(0);
});
