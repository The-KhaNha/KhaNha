import { expect, test } from '@playwright/test';
import {
  managed,
  menu,
  mockApi,
  noHorizontalOverflow,
  signIn,
  store,
  summary,
  sheetHistorySettled,
} from './fixtures';

// Any real JPEG will do: the seed's photos live with the server since the client stopped bundling them (P3 PR 12b).
const SEED_PHOTO = '../server/scripts/seed-photos/cold-coffee.jpg';

test('a manager closes today and the store list says so', async ({ page }) => {
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'PLACED', {
    memberships: [
      { storeId: store.id, storeSlug: store.slug, storeName: store.name, role: 'MANAGER' },
    ],
  });
  const closed = {
    ...store,
    isOpen: false,
    openState: 'CLOSED' as const,
    openLabel: 'Closed for Diwali',
  };
  let exceptions: unknown[] = [];
  const posted: unknown[] = [];
  // Registered after mockApi, so these win: the store answers as closed once the exception exists.
  await page.route('**/api/stores/s1/manage/hours', (route) =>
    route.fulfill({ json: { timezone: 'Asia/Kolkata', hours: [], exceptions } }),
  );
  await page.route('**/api/stores/s1/schedule-exceptions', (route) => {
    posted.push(route.request().postDataJSON());
    exceptions = [{ id: 'e1', opensAt: null, closesAt: null, ...(posted[0] as object) }];
    return route.fulfill({ status: 201, json: { exception: exceptions[0] } });
  });
  await page.route('**/api/stores', (route) =>
    route.fulfill({ json: { stores: [summary(exceptions.length ? closed : store)] } }),
  );
  // With one store, / also loads its detail: both must agree or the card flips back to Open.
  await page.route('**/api/stores/cafe', (route) =>
    route.fulfill({ json: { store: exceptions.length ? closed : store } }),
  );

  await page.goto('/staff/cafe/manage/hours');
  await expect(page.getByLabel('Monday opens')).toHaveCount(0);
  await noHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Closed for …' }).click();
  await page.getByLabel('Label').fill('Closed for Diwali');
  await page.getByRole('button', { name: 'Add special day' }).click();
  await expect(page.getByText('Closed for Diwali').first()).toBeVisible();
  expect(posted[0]).toMatchObject({ kind: 'CLOSED', label: 'Closed for Diwali' });

  await page.goto('/');
  await expect(page.getByText('Closed for Diwali')).toBeVisible();
});

test('a manager adds an item and a customer sees it', async ({ page }) => {
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'PLACED', {
    memberships: [
      { storeId: store.id, storeSlug: store.slug, storeName: store.name, role: 'MANAGER' },
    ],
  });
  const added = { ...menu.categories[0]!.items[0]!, id: 'i9', name: 'Masala Chai', price: 30 };
  let created = false;
  await page.route('**/api/stores/s1/menu-items', (route) => {
    if (route.request().method() === 'POST') {
      created = true;
      return route.fulfill({
        status: 201,
        json: { item: { ...added, isEnabled: true, archivedAt: null } },
      });
    }
    return route.fulfill({ json: { items: [] } });
  });
  // The customer's menu answers with the new item once it exists.
  await page.route('**/api/stores/cafe/menu', (route) =>
    route.fulfill({
      json: created
        ? { ...menu, categories: [{ name: 'Coffee', items: [added] }], popular: [] }
        : menu,
    }),
  );

  await page.goto('/staff/cafe/manage/menu');
  await noHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Add item' }).first().click();
  await page.getByLabel('Name').fill('Masala Chai');
  await page.getByLabel('Price (₹)').fill('30');
  await page.getByLabel('Category', { exact: true }).last().fill('Coffee');
  await page.getByRole('dialog').getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await sheetHistorySettled(page);

  await page.goto('/s/cafe/menu');
  await expect(page.getByText('Masala Chai').first()).toBeVisible();
});

test('the editor sends a blank category as null, and an item in "Others" can be added at 360px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'PLACED', {
    memberships: [
      { storeId: store.id, storeSlug: store.slug, storeName: store.name, role: 'MANAGER' },
    ],
  });
  const added = {
    ...menu.categories[0]!.items[0]!,
    id: 'i8',
    name: 'Loose Tea',
    category: 'Others',
  };
  let sent: { category?: string | null } | null = null;
  await page.route('**/api/stores/s1/menu-items', (route) => {
    if (route.request().method() === 'POST') {
      sent = route.request().postDataJSON();
      return route.fulfill({
        status: 201,
        json: { item: { ...added, isEnabled: true, archivedAt: null } },
      });
    }
    return route.fulfill({ json: { items: [] } });
  });
  await page.route('**/api/stores/cafe/menu', (route) =>
    route.fulfill({
      json: sent
        ? {
            ...menu,
            categories: [...menu.categories, { name: 'Others', items: [added] }],
          }
        : menu,
    }),
  );

  await page.goto('/staff/cafe/manage/menu');
  await page.getByRole('button', { name: 'Add item' }).first().click();
  await page.getByLabel('Name').fill('Loose Tea');
  await page.getByLabel('Price (₹)').fill('20');
  await page.getByRole('dialog').getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await sheetHistorySettled(page);
  expect(sent).toMatchObject({ category: null });

  await page.goto('/s/cafe/menu');
  await expect(page.getByRole('heading', { name: 'Others' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add Loose Tea to cart' })).toBeVisible();
  await noHorizontalOverflow(page);
});

test('a manager adds an item with a photo, and a phone downloads its 400w size', async ({
  page,
  browserName,
}) => {
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'PLACED', {
    memberships: [
      { storeId: store.id, storeSlug: store.slug, storeName: store.name, role: 'MANAGER' },
    ],
  });
  const variant = (w: number) => `/media/stores/s1/variants/abc-${w}.webp`;
  // Filled by the routes below: what the browser sent.
  const captured: { photo?: Buffer; photoType?: string; item?: Record<string, unknown> } = {};
  await page.route('**/api/stores/s1/media/uploads', (route) =>
    route.fulfill({
      status: 201,
      json: {
        uploadId: 'u1',
        upload: {
          method: 'PUT',
          url: '/api/stores/s1/media/uploads/u1/file',
          headers: { 'Content-Type': 'image/jpeg' },
        },
      },
    }),
  );
  await page.route('**/api/stores/s1/media/uploads/u1/file', (route) => {
    captured.photo = route.request().postDataBuffer() ?? undefined;
    captured.photoType = route.request().headers()['content-type'];
    return route.fulfill({ status: 204 });
  });
  const processed = {
    id: 'u1',
    status: 'PROCESSED',
    contentType: 'image/jpeg',
    byteSize: 1,
    url: variant(900),
    variants: [
      { width: 400, height: 300, url: variant(400) },
      { width: 900, height: 675, url: variant(900) },
    ],
    failure: null,
    createdAt: new Date().toISOString(),
  };
  await page.route('**/api/stores/s1/media/uploads/u1/complete', (route) =>
    route.fulfill({ json: { upload: { ...processed, status: 'UPLOADED', variants: null } } }),
  );
  await page.route('**/api/stores/s1/media/uploads/u1', (route) =>
    route.fulfill({ json: { upload: processed } }),
  );
  // Any photo will do for the variants: a bundled one.
  await page.route(
    (url) => url.pathname.startsWith('/media/'),
    (route) => route.fulfill({ path: SEED_PHOTO, contentType: 'image/jpeg' }),
  );
  const added = {
    ...menu.categories[0]!.items[0]!,
    id: 'i9',
    name: 'Filter Coffee',
    imageUrl: variant(900),
    imageSrcSet: `${variant(400)} 400w, ${variant(900)} 900w`,
  };
  await page.route('**/api/stores/s1/menu-items', (route) => {
    if (route.request().method() === 'POST') {
      captured.item = route.request().postDataJSON();
      return route.fulfill({
        status: 201,
        json: { item: { ...added, isEnabled: true, archivedAt: null } },
      });
    }
    return route.fulfill({ json: { items: [] } });
  });
  await page.route('**/api/stores/cafe/menu', (route) =>
    route.fulfill({
      json: captured.item
        ? { ...menu, categories: [{ name: 'Coffee', items: [added] }], popular: [] }
        : menu,
    }),
  );

  await page.goto('/staff/cafe/manage/menu');
  await page.getByRole('button', { name: 'Add item' }).first().click();
  await page.getByLabel('Name').fill('Filter Coffee');
  await page.getByLabel('Price (₹)').fill('40');
  await page.getByLabel('Category', { exact: true }).last().fill('Coffee');
  await page.locator('input[type="file"]').setInputFiles(SEED_PHOTO);
  await expect(page.getByText('New photo ready. Save to use it.')).toBeVisible();
  await noHorizontalOverflow(page);
  // The browser redrew it as a JPEG before sending. Playwright's WebKit never hands a route a Blob body (text and
  // ArrayBuffer bodies, yes; checked 15 November 2026), so there the header is what can be seen of it.
  expect(captured.photoType).toBe('image/jpeg');
  if (browserName !== 'webkit')
    expect(captured.photo?.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  await page.getByRole('dialog').getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await sheetHistorySettled(page);
  expect(captured.item).toMatchObject({ imageUploadId: 'u1' });

  await page.goto('/s/cafe/menu');
  // The 400w file is the first one every photo loads (useSharperPhoto sharpens it later only where the box needs it).
  const img = page.locator('img[src*="abc-400"]').first();
  await expect(img).toBeVisible();
  await expect
    .poll(() => img.evaluate((el) => (el as HTMLImageElement).currentSrc))
    .toContain(variant(400));
});

test('staff marks an item sold out on the Stock view and the menu shows it', async ({ page }) => {
  await mockApi(page);
  await signIn(page, 'STAFF');
  const first = menu.categories[0]!.items[0]!;
  let soldOut = false;
  const current = () => ({
    ...first,
    stockQuantity: soldOut ? 0 : 8,
    isAvailable: !soldOut,
  });
  await page.route('**/api/stores/s1/stock', (route) =>
    route.fulfill({
      json: { items: [{ ...current(), isEnabled: true, archivedAt: null }], lowStockThreshold: 5 },
    }),
  );
  await page.route(`**/api/stores/s1/menu-items/${first.id}/stock`, (route) => {
    expect(route.request().postDataJSON()).toEqual({ set: 0 });
    soldOut = true;
    return route.fulfill({ json: { stockQuantity: 0 } });
  });
  await page.route('**/api/stores/cafe/menu', (route) =>
    route.fulfill({
      json: { ...menu, categories: [{ name: 'Coffee', items: [current()] }], popular: [] },
    }),
  );

  await page.goto('/staff/cafe');
  await page.getByRole('button', { name: 'Stock' }).click();
  await expect(page.getByLabel(`${first.name}: 8 left`)).toBeVisible();
  await noHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Mark sold out' }).click();
  await expect(page.getByLabel(`${first.name}: 0 left`)).toBeVisible();
  expect(soldOut).toBe(true);

  await page.goto('/s/cafe/menu');
  await expect(page.getByText('Sold out').first()).toBeVisible();
});

test('the owner opens a branch, gives it an address and publishes it', async ({ page }) => {
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'PLACED', { ownedBrands: [store.brand] });
  let branch = managed(store, {
    id: 's9',
    slug: 'north-gate',
    name: 'North Gate',
    status: 'DRAFT',
    address: null,
  });
  let opened = false;
  await page.route('**/api/brands/mine', (route) =>
    route.fulfill({
      json: {
        brands: [
          {
            ...store.brand,
            template: managed(store, {
              id: 't1',
              slug: 'cafe-template',
              status: 'DRAFT',
              isTemplate: true,
            }),
            stores: [managed(store), ...(opened ? [branch] : [])],
          },
        ],
      },
    }),
  );
  await page.route('**/api/brands/b1/stores', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ name: 'North Gate' });
    opened = true;
    return route.fulfill({ status: 201, json: { store: branch } });
  });
  await page.route('**/api/stores/s9/manage', (route) =>
    route.fulfill({
      json: { store: branch, brand: store.brand, missing: branch.address ? [] : ['address'] },
    }),
  );
  await page.route('**/api/stores/s9/profile', (route) => {
    branch = { ...branch, address: route.request().postDataJSON().addressLine };
    return route.fulfill({ json: { store: branch } });
  });
  await page.route('**/api/stores/s9/publish', (route) => {
    branch = { ...branch, status: 'ACTIVE' };
    return route.fulfill({ json: { store: branch } });
  });

  await page.goto('/staff');
  await expect(page.getByText('Brand template')).toBeVisible();
  await noHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Open a branch' }).click();
  await page.getByLabel('Branch name').fill('North Gate');
  await page.getByRole('button', { name: 'Open the branch' }).click();
  await expect(page).toHaveURL(/\/staff\/north-gate\/manage\/profile/);
  const goLive = page.getByRole('region', { name: 'Go live' });
  await expect(goLive.getByRole('button', { name: 'Publish' })).toBeDisabled();
  await page.getByLabel('Address').fill('Gate 2, North Campus');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(goLive.getByRole('button', { name: 'Publish' })).toBeEnabled();
  await noHorizontalOverflow(page);
  await goLive.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Customers can find it and order.')).toBeVisible();
});

test('a manager sees a complaint with its photo, declines it with a reason, and the list empties', async ({
  page,
}) => {
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'PLACED', {
    memberships: [
      { storeId: store.id, storeSlug: store.slug, storeName: store.name, role: 'MANAGER' },
    ],
  });
  const complaint = {
    id: 'c1',
    order: { id: 'o1', orderNumber: 12, pickupToken: '482', storeName: store.name },
    kind: 'WRONG_ITEM',
    body: 'I got a tea, not a coffee',
    status: 'OPEN',
    resolution: null,
    resolutionNote: null,
    photo: 'READY',
    createdAt: new Date(Date.now() - 6 * 3600_000).toISOString(),
    resolvedAt: null,
    customerName: 'Asha',
    escalationReason: null,
    storeNote: null,
  };
  let answered: Record<string, unknown> | null = null;
  let photoAuth: string | undefined;
  await page.route('**/api/stores/s1/complaints?status=open', (route) =>
    route.fulfill({ json: { complaints: answered ? [] : [complaint] } }),
  );
  await page.route('**/api/stores/s1/complaints/c1/decide', (route) => {
    answered = route.request().postDataJSON();
    return route.fulfill({
      json: { complaint: { ...complaint, status: 'RESOLVED', resolution: 'DECLINED' } },
    });
  });
  await page.route('**/api/complaints/c1/photo', (route) => {
    photoAuth = route.request().headers().authorization;
    return route.fulfill({ contentType: 'image/jpeg', path: SEED_PHOTO });
  });

  await page.goto('/staff/cafe/manage/complaints');
  await expect(page.getByText('I got a tea, not a coffee')).toBeVisible();
  await expect(page.getByText('6 of 48 hours used')).toBeVisible();
  // The picture is a blob fetched with the session's token, never a URL the page could share.
  await expect(page.getByRole('img', { name: 'Photo of the problem' })).toHaveAttribute(
    'src',
    /^blob:/,
  );
  expect(photoAuth).toMatch(/^Bearer /);
  await noHorizontalOverflow(page);

  await page.getByRole('button', { name: 'Answer', exact: true }).click();
  await page.getByRole('button', { name: 'Put it right' }).click();
  await page.getByRole('option', { name: 'Decline' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByText('Tell the customer why.')).toBeVisible();
  await page.getByLabel('Note for the customer').fill('Checked at the counter');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByText('No open complaints.')).toBeVisible();
  expect(answered).toEqual({ decision: 'DECLINED', note: 'Checked at the counter' });
});

test('a manager sets up a weekly pre-order at 360px without typing a time', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'PLACED', {
    memberships: [
      { storeId: store.id, storeSlug: store.slug, storeName: store.name, role: 'MANAGER' },
    ],
  });
  const posted: unknown[] = [];
  const saved: unknown[] = [];
  await page.route('**/api/stores/s1/order-windows', (route) => {
    if (route.request().method() === 'POST') {
      posted.push(route.request().postDataJSON());
      saved.push({ id: 'w1', runs: [], ...(posted[0] as object) });
      return route.fulfill({ status: 201, json: { orderWindow: saved[0] } });
    }
    return route.fulfill({ json: { orderWindows: saved } });
  });

  await page.goto('/staff/cafe/manage/pre-orders');
  await page.getByRole('button', { name: 'New pre-order' }).click();
  // Pre-orders are on site-wide now, so the "not switched on" notice is gone.
  await expect(page.getByText(/customers cannot order these yet/)).toBeHidden();
  await page.getByLabel('Name', { exact: true }).fill('Friday coffee night');
  const first = menu.categories[0]!.items[0]!.name;
  await page.getByRole('button', { name: new RegExp(first) }).click();
  await page.getByRole('button', { name: 'Every week' }).click();
  await page.getByRole('button', { name: 'Friday' }).click();
  const opensAt = page.getByRole('button', { name: /^Orders open at / });
  // Opened by key: under Playwright a click on this picker lands with the page scrolling under it, which closes the list.
  await opensAt.focus();
  await opensAt.press('ArrowDown');
  await page.getByRole('option', { name: '10:00 AM' }).click();
  await expect(page.getByTestId('preorder-sentence')).toContainText(
    `Customers can order ${first} from Tuesday 10:00 until Friday 17:00 and collect it on Friday between 19:30 and 20:30.`,
  );
  await noHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Save pre-order' }).click();
  await expect(page.getByText('Friday coffee night')).toBeVisible();
  expect(posted[0]).toMatchObject({
    name: 'Friday coffee night',
    repeatWeekdays: [5],
    opensDaysBefore: 3,
    opensAt: '10:00',
    cutoffAt: '17:00',
    pickupFrom: '19:30',
    pickupUntil: '20:30',
  });
});

test('a manager picks a cancellation policy at 360px, and the saved one is what customers read', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'PLACED', {
    memberships: [
      { storeId: store.id, storeSlug: store.slug, storeName: store.name, role: 'MANAGER' },
    ],
  });
  const put: unknown[] = [];
  await page.route('**/api/stores/s1/cancellation-policy', (route) => {
    const body = route.request().postDataJSON() as { rules: unknown[] };
    put.push(body);
    // As the API answers: the policy it saved, with the rules it was sent (an empty list is no policy the editor shows).
    return route.fulfill({
      json: {
        cancellationPolicy: {
          version: 2,
          template: 'CUSTOM',
          summary: 'Before preparing starts: a full refund. No cancellation once preparing starts.',
          rules: body.rules,
        },
      },
    });
  });

  await page.goto('/staff/cafe/manage/policy');
  await expect(page.getByText('No cancellation once your order is placed.')).toBeVisible();
  await page.getByLabel('Custom').check();
  // The site allows no fee here, so there is no percentage to type.
  await expect(page.getByLabel(/Refund \(%\)/)).toHaveCount(0);
  await page.getByLabel('Free window (minutes after paying)').first().fill('');
  await expect(page.getByRole('status').filter({ hasText: 'Customers will read' })).toContainText(
    'Before preparing starts: a full refund',
  );
  await noHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved')).toBeVisible();
  expect(put[0]).toMatchObject({
    template: 'CUSTOM',
    rules: [
      { stage: 'PLACED', customerMayCancel: true, refundPercent: 100 },
      { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
    ],
  });
});

test("a manager posts today's special at 360px and a customer sees it on the banner", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'PLACED', {
    memberships: [
      { storeId: store.id, storeSlug: store.slug, storeName: store.name, role: 'MANAGER' },
    ],
  });
  const posted: Record<string, unknown>[] = [];
  const saved: Record<string, unknown>[] = [];
  await page.route('**/api/stores/s1/announcements', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      posted.push(body);
      saved.push({ id: 'a1', imageUrl: null, position: 0, createdAt: body.startsAt, ...body });
      return route.fulfill({ status: 201, json: { announcement: saved[0] } });
    }
    return route.fulfill({ json: { announcements: saved } });
  });
  await page.route('**/api/stores/cafe/menu', (route) =>
    route.fulfill({
      json: {
        ...menu,
        banner: saved.map((s) => ({
          id: s.id,
          kind: s.kind,
          title: s.title,
          body: s.body,
          imageUrl: null,
          menuItemId: null,
          orderWindowRunId: null,
        })),
      },
    }),
  );

  await page.goto('/staff/cafe/manage/banner');
  await expect(page.getByText('No posted slides')).toBeVisible();
  await page.getByRole('button', { name: 'New slide' }).click();
  await page.getByLabel('Title').fill('Paneer roll, today only');
  await page.getByLabel('Text').fill('Fresh at noon');
  await noHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Post' }).click();
  await expect(page.getByRole('button', { name: 'Open Paneer roll, today only' })).toBeVisible();
  await expect(page.getByRole('region', { name: "What's on" })).toBeVisible();
  await noHorizontalOverflow(page);
  expect(posted[0]).toMatchObject({ kind: 'SPECIAL', title: 'Paneer roll, today only' });

  await page.goto('/s/cafe/menu');
  const banner = page.getByRole('region', { name: "What's on" });
  await expect(banner.getByText('Paneer roll, today only')).toBeVisible();
  await banner.getByRole('button', { name: 'Hide this' }).click();
  await expect(banner).toHaveCount(0);
  await noHorizontalOverflow(page);
});
