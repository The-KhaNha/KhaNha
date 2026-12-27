// A manager changes what customers see and puts it back: a dish off the menu, one unit of stock, a pause. Every change
// is undone in a `finally`. It runs after the other shards (the workflow's `store` job): they order from this store.
import { expect, test, type Page } from '@playwright/test';
import { STORE_SLUG, openSession, sendRetrying, skipped, storeId } from './support';

interface Dish {
  id: string;
  isAvailable: boolean;
  isEnabled: boolean;
  archivedAt: string | null;
  preorder: unknown;
  stockQuantity: number | null;
}

const answered = (page: Page, method: string, path: string) =>
  page.waitForResponse(
    (r) => r.request().method() === method && new URL(r.url()).pathname === `/api${path}`,
  );

test('a dish marked unavailable leaves the public menu, and comes back', async ({ browser }) => {
  const { context, page, api } = await openSession(browser, 'MANAGER', []);
  const store = await storeId(api);
  const { items } = await api.get<{ items: Dish[] }>(`/stores/${store}/menu-items`);
  const publicDishes = async () => {
    const menu = await api.get<{ categories: { items: Dish[] }[] }>(`/stores/${STORE_SLUG}/menu`);
    return menu.categories.flatMap((c) => c.items);
  };
  // Only the public menu says whether a dish is sold by pre-order: the managed one always answers null.
  const onSale = new Set(
    (await publicDishes()).filter((i) => i.isAvailable && !i.preorder).map((i) => i.id),
  );
  const dish = items.find((i) => i.isEnabled && i.isAvailable && !i.archivedAt && onSale.has(i.id));
  expect(dish, 'no dish is on the menu').toBeTruthy();
  const onPublicMenu = async () =>
    (await publicDishes()).some((i) => i.id === dish!.id && i.isAvailable);
  const path = `/stores/${store}/menu-items/${dish!.id}`;
  try {
    await page.goto(`/staff/${STORE_SLUG}/manage/menu`);
    const saved = answered(page, 'PATCH', path);
    await page
      .locator(`[data-testid="journey-menu-item"][data-item-id="${dish!.id}"] [role="switch"]`)
      .click();
    expect((await saved).status()).toBe(200);
    await expect.poll(onPublicMenu).toBe(false);
  } finally {
    await api.patch(path, { isAvailable: true });
    await expect.poll(onPublicMenu).toBe(true);
    await context.close();
  }
});

test('one unit of stock added and taken away', async ({ browser }) => {
  const { context, page, api } = await openSession(browser, 'MANAGER', []);
  const store = await storeId(api);
  const read = async () => (await api.get<{ items: Dish[] }>(`/stores/${store}/stock`)).items;
  const dish = (await read()).find((i) => i.stockQuantity !== null && i.stockQuantity < 100_000);
  if (!dish) {
    await context.close();
    return skipped('no dish at this store counts its stock');
  }
  const before = dish.stockQuantity!;
  const count = async () => (await read()).find((i) => i.id === dish.id)?.stockQuantity;
  const path = `/stores/${store}/menu-items/${dish.id}/stock`;
  try {
    await page.goto(`/staff/${STORE_SLUG}/manage/stock`);
    const row = page.locator(`[data-testid="journey-stock-row"][data-item-id="${dish.id}"]`);
    for (const [hook, expected] of [
      ['journey-stock-more', before + 1],
      ['journey-stock-less', before],
    ] as const) {
      const saved = answered(page, 'PATCH', path);
      await row.getByTestId(hook).click();
      expect((await saved).status()).toBe(200);
      expect(await count()).toBe(expected);
    }
  } finally {
    try {
      // Sent without reading first: a failing read must not leave the extra unit on the shelf.
      const { status } = await sendRetrying(api, 'PATCH', path, { set: before });
      expect.soft(status, `stock of dish ${dish.id} was not put back`).toBe(200);
      // A read that fails here must not replace the journey's own failure.
      const restored = await count().catch(() => undefined);
      expect.soft(restored, `stock of dish ${dish.id}`).toBe(before);
    } finally {
      await context.close();
    }
  }
});

test('a paused store says so to the public, and resumes', async ({ browser }) => {
  const { context, page, api } = await openSession(browser, 'MANAGER', []);
  const state = async () =>
    (await api.get<{ store: { openState: string } }>(`/stores/${STORE_SLUG}`)).store.openState;
  const store = await storeId(api);
  if ((await state()) === 'PAUSED') {
    await context.close();
    return skipped('the store was already paused: left as it is');
  }
  try {
    await page.goto(`/staff/${STORE_SLUG}`);
    await page.getByTestId('journey-pause').first().click();
    const paused = answered(page, 'POST', `/stores/${store}/pause`);
    // The first choice is the shortest timed one: it ends by itself should the run die here.
    await page.getByTestId('journey-pause-for').first().click();
    expect((await paused).status()).toBe(200);
    expect(await state()).toBe('PAUSED');

    const resumed = answered(page, 'POST', `/stores/${store}/resume`);
    await page.getByTestId('journey-resume').first().click();
    expect((await resumed).status()).toBe(200);
    expect(await state()).not.toBe('PAUSED');
  } finally {
    await api.post(`/stores/${store}/resume`);
    await context.close();
  }
});
