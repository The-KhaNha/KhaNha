import { expect, test } from '@playwright/test';
import { config, mockApi, signIn, watchConsole } from './fixtures';

// P6.3 on mocked answers: the ask on an active order, the permission granted, the subscription posted exactly once.
const PUBLIC_KEY =
  'BFq44HHG5_gnkJREKjv8wJDrBLEzPFRfQj-uMwB5TFB7pE_fhgozFyj6ZobgCwgrd5SjkRz40YYu4FNB4QWXJL4';

// Headless Chromium reports Notification.permission as "denied" even after grantPermissions (the Permissions API says
// granted), and a denied device is never asked: this makes the page see what a real, granted browser reports.
// Playwright's WebKit has no Push API (no PushManager), so the card there is the add-to-home-screen hint; that rule is
// unit-tested (notificationRules).
test.skip(({ browserName }) => browserName === 'webkit', "Playwright's WebKit has no Push API");

function grantedNotification() {
  Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
  Notification.requestPermission = () => Promise.resolve('granted');
}

test('the customer opts in from the order page and the subscription is posted once', async ({
  page,
  context,
}) => {
  const problems = watchConsole(page);
  await context.grantPermissions(['notifications']);
  await mockApi(page);
  await page.route('**/api/config', (route) =>
    route.fulfill({
      json: {
        ...config,
        features: { ...config.features, notifications_push: true },
        push: { publicKey: PUBLIC_KEY },
      },
    }),
  );
  await signIn(page, 'CUSTOMER', 'PLACED');
  await page.addInitScript(grantedNotification);
  // Headless browsers have no push service: the browser's own subscribe is stubbed, the rest (permission, worker
  // registration, the POST) runs for real.
  await page.addInitScript(() => {
    const rand = (n: number) =>
      Array.from(
        { length: n },
        () =>
          'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_'[
            Math.floor(Math.random() * 64)
          ],
      ).join('');
    PushManager.prototype.subscribe = () =>
      Promise.resolve({
        toJSON: () => ({
          endpoint: `https://fcm.googleapis.com/fcm/send/${rand(40)}`,
          keys: { p256dh: rand(87), auth: rand(22) },
        }),
        unsubscribe: () => Promise.resolve(true),
      } as unknown as PushSubscription);
  });
  const posts: unknown[] = [];
  await page.route('**/api/me/push-subscriptions', (route) => {
    posts.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { subscription: { id: 'sub-1' } } });
  });

  await page.goto('/orders/o1');
  await expect(page.getByText("Get a ping when it's ready?")).toBeVisible();
  const response = page.waitForResponse('**/api/me/push-subscriptions');
  await page.getByRole('button', { name: 'Turn on' }).click();
  expect((await response).status()).toBe(201);

  await expect(page.getByText("Get a ping when it's ready?")).toBeHidden();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({
    endpoint: expect.stringMatching(/^https:\/\/fcm\.googleapis\.com\//),
  });
  expect(problems).toEqual([]);
});

test('Not now is remembered on this device', async ({ page }) => {
  await page.addInitScript(grantedNotification);
  await mockApi(page);
  await page.route('**/api/config', (route) =>
    route.fulfill({
      json: {
        ...config,
        features: { ...config.features, notifications_push: true },
        push: { publicKey: PUBLIC_KEY },
      },
    }),
  );
  await signIn(page, 'CUSTOMER', 'PLACED');
  await page.goto('/orders/o1');
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: /order/i }).first()).toBeVisible();
  await expect(page.getByText("Get a ping when it's ready?")).toBeHidden();
});

test('the ask fits a 360px phone at 200% text, Not now still on screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(grantedNotification);
  await mockApi(page);
  await page.route('**/api/config', (route) =>
    route.fulfill({
      json: {
        ...config,
        features: { ...config.features, notifications_push: true },
        push: { publicKey: PUBLIC_KEY },
      },
    }),
  );
  await signIn(page, 'CUSTOMER', 'PLACED');
  await page.goto('/orders/o1');
  await expect(page.getByText("Get a ping when it's ready?")).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const box = await page.getByRole('button', { name: 'Not now' }).boundingBox();
  expect(box && box.x + box.width).toBeLessThanOrEqual(360);
});
