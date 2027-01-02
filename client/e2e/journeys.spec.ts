import { expect, test, type Page } from '@playwright/test';
import fallbacks from '../src/config/fallbacks.json' with { type: 'json' };
import type { Order, OrderStatus, User } from '../src/types/api';
import {
  apiError,
  CART_LINE,
  mockApi,
  mockSupabaseToken,
  seedCart,
  signIn,
  store,
} from './fixtures';

// The user stories end to end on mocked answers: what a person does, and what the client sends and shows for it. The
// mocks are strict (fixtures.ts): a request the real client would not send is refused, so a spec cannot pass on one.

test.beforeEach(async ({ page }) => mockApi(page));

const orderAt = (status: OrderStatus): Order => {
  const now = new Date().toISOString();
  return {
    id: 'o1',
    orderNumber: 1042,
    status,
    paymentStatus: 'PAID',
    total: 240,
    customerName: 'Anishka',
    hasPhone: false,
    note: null,
    estimatedReadyAt: now,
    holdExpiresAt: null,
    preorder: null,
    acceptanceDeadline: null,
    promisedReadyAt: null,
    slaBreachedAt: null,
    readyAt: null,
    pickupDeadline: null,
    statusReason: null,
    payment: null,
    refunds: [],
    pickup: null,
    createdAt: now,
    updatedAt: now,
    store: { id: store.id, name: store.name, slug: store.slug, timezone: store.timezone },
    items: [
      {
        id: 'l1',
        menuItemId: 'i1',
        name: 'Cold Coffee',
        unitPrice: 120,
        quantity: 2,
        lineTotal: 240,
        note: null,
      },
    ],
  };
};

const storage = (page: Page) =>
  page.evaluate(() => ({
    local: Object.fromEntries(Object.entries(localStorage)),
    session: Object.fromEntries(Object.entries(sessionStorage)),
  }));

test('a customer pays and lands on the placed order, the cart emptied only then, with the body the server expects', async ({
  page,
}) => {
  await signIn(page, 'CUSTOMER');
  await seedCart(page);
  await page.goto('/checkout');
  await page.getByLabel('Phone', { exact: true }).fill('98765 43210');
  const [request] = await Promise.all([
    page.waitForRequest(
      (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/checkout',
    ),
    page.getByRole('button', { name: /^Pay · ₹240/ }).click(),
  ]);

  expect(request.postDataJSON()).toMatchObject({
    storeId: store.id,
    items: [{ menuItemId: CART_LINE.menuItemId, quantity: CART_LINE.quantity }],
    idempotencyKey: expect.any(String),
    policyVersion: expect.any(Number),
  });
  // The fixture's payment page sends the browser straight back to the order, which asks the server to confirm it.
  await expect(page).toHaveURL(/\/orders\/o1$/);
  await expect(page.getByText('#1042').first()).toBeVisible();
  await expect
    .poll(async () => JSON.parse((await storage(page)).local.khanha_cart ?? '{}').state.lines)
    .toEqual([]);
  const { local } = await storage(page);
  expect(JSON.parse(local.khanha_checkout_key ?? '{}').state?.idempotencyKey ?? null).toBeNull();
});

test('staff move an order PLACED, PREPARING, READY, COLLECTED; Cancel is offered only before READY', async ({
  page,
}) => {
  await signIn(page, 'STAFF');
  let current = orderAt('PLACED');
  const commands: string[] = [];
  await page.route('**/api/stores/s1/orders', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { orders: [current] } })
      : route.fulfill({
          status: 405,
          json: { error: { code: 'METHOD_NOT_ALLOWED', message: 'x' } },
        }),
  );
  const moves = { start: 'PREPARING', ready: 'READY', collect: 'COLLECTED' } as const;
  await page.route(/\/api\/stores\/s1\/orders\/o1\/(start|ready|collect)$/, (route) => {
    const command = new URL(route.request().url()).pathname.split('/').pop() as keyof typeof moves;
    commands.push(command);
    current = {
      ...orderAt(moves[command]),
      id: 'o1',
      updatedAt: new Date(Date.now() + 1000).toISOString(),
    };
    return route.fulfill({ json: { order: current } });
  });

  await page.goto('/staff/cafe');
  const card = page.getByRole('article');
  await expect(card).toContainText('#1042');
  // Cancel is in the opened order, never on the tile.
  const offersCancel = async (count: number) => {
    await expect(card.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);
    await card.getByRole('button', { name: 'Open order #1042' }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('button', { name: 'Cancel order' })).toHaveCount(count);
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
  };
  await offersCancel(1);

  await card.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(card.getByRole('button', { name: 'Ready', exact: true })).toBeVisible();
  await offersCancel(1);

  await card.getByRole('button', { name: 'Ready', exact: true }).click();
  await expect(card.getByRole('button', { name: 'Hand over' })).toBeVisible();
  await offersCancel(0);

  await card.getByRole('button', { name: 'Hand over' }).click();
  await expect.poll(() => commands.length).toBe(3);
  expect(commands).toEqual(['start', 'ready', 'collect']);
  await expect(page.getByRole('button', { name: 'Hand over' })).toHaveCount(0);
});

test('the order page follows the order PLACED, PREPARING, READY as it polls', async ({ page }) => {
  await page.clock.install();
  await signIn(page, 'CUSTOMER');
  let status: OrderStatus = 'PLACED';
  let reads = 0;
  await page.route('**/api/orders/o1', (route) => {
    reads += 1;
    return route.fulfill({ json: { order: orderAt(status) } });
  });
  await page.goto('/orders/o1');
  await expect(page.getByText('Order received').first()).toBeVisible();

  for (const [next, title] of [
    ['PREPARING', 'Being prepared'],
    ['READY', 'Ready for pickup'],
  ] as const) {
    status = next;
    const before = reads;
    await page.clock.runFor(fallbacks.polling.orderMs + 100);
    await expect.poll(() => reads).toBeGreaterThan(before);
    await expect(page.getByText(title).first()).toBeVisible();
  }
});

test('signing out leaves no user data in browser storage', async ({ page }) => {
  await signIn(page, 'CUSTOMER');
  await seedCart(page);
  await page.route('**/auth/v1/logout**', (route) =>
    route.fulfill({
      status: 204,
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
    }),
  );
  await page.goto('/orders');
  await expect(page.getByText('#1042')).toBeVisible();
  // A draft typed at checkout is user data too (khanha_checkout).
  await page.goto('/checkout');
  await page.getByLabel('Phone', { exact: true }).fill('98765 43210');
  expect(JSON.stringify(await storage(page))).toContain('98765');

  await page.goto('/profile');
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/(s\/cafe)?$/);

  const { local, session } = await storage(page);
  // lib/storageKeys.test.ts classifies the keys: the public cache (khanha_cache:v<n>:<key>) and the device's cart may stay.
  const kept = (key: string) => key.startsWith('khanha_cache') || key === 'khanha_cart';
  // A store that was reset keeps its key with every field null: nobody's data.
  const emptied = (value: string) =>
    Object.values(JSON.parse(value).state as Record<string, unknown>).every((v) => v === null);
  const left = Object.entries({ ...local, ...session }).filter(
    ([key, value]) =>
      !kept(key) &&
      (key.startsWith('khanha_') || key.startsWith('sb-')) &&
      !(['khanha_auth', 'khanha_checkout'].includes(key) && emptied(value)),
  );
  expect(left.map(([key]) => key)).toEqual([]);
  expect(JSON.stringify({ local, session })).not.toContain('98765');
  expect(JSON.stringify({ local, session })).not.toContain('a@example.com');
});

test('an invite link: sign in, land on the store board, and the token leaves the address bar', async ({
  page,
}) => {
  const user: User = {
    id: 'u2',
    name: 'Ravi',
    email: 'ravi@example.com',
    emailVerified: true,
    phone: null,
    role: 'CUSTOMER',
    createdAt: new Date().toISOString(),
    memberships: [],
    ownedBrands: [],
  };
  await mockSupabaseToken(page, user);
  let accepted: unknown = null;
  await page.route('**/api/me/invites/accept', (route) => {
    accepted = route.request().postDataJSON();
    return route.fulfill({
      status: 201,
      json: {
        membership: {
          id: 'm1',
          role: 'STAFF',
          store: { id: store.id, slug: store.slug, name: store.name },
        },
      },
    });
  });
  // The board it lands on.
  await page.route('**/api/stores/s1/orders', (route) => route.fulfill({ json: { orders: [] } }));

  await page.goto('/join#invite-token-123');
  await expect(page.getByRole('heading', { name: 'Join the team' })).toBeVisible();
  expect(page.url(), 'the token is gone from the address bar at once').not.toContain(
    'invite-token',
  );
  expect(accepted, 'nothing is accepted while signed out').toBeNull();

  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.getByLabel('Email', { exact: true }).fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('test1234');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page).toHaveURL(/\/staff\/cafe$/);
  expect(accepted).toEqual({ token: 'invite-token-123' });
  expect(page.url()).not.toContain('#');
});

test('staff open a ticket, call the customer once and hand the order over', async ({ page }) => {
  await signIn(page, 'STAFF', 'READY');
  const ready = { ...orderAt('READY'), hasPhone: true };
  let reveals = 0;
  let collected: unknown = null;
  await page.route('**/api/stores/s1/orders', (route) =>
    route.fulfill({ json: { orders: [ready] } }),
  );
  await page.route('**/api/stores/s1/orders/o1', (route) =>
    route.fulfill({
      json: {
        order: { ...ready, timeline: [{ type: 'placed', at: ready.createdAt, by: 'customer' }] },
      },
    }),
  );
  await page.route('**/api/stores/s1/orders/o1/reveal-phone', (route) => {
    reveals += 1;
    return route.fulfill({ json: { phone: '98765 43210' } });
  });
  await page.route('**/api/stores/s1/orders/o1/collect', (route) => {
    collected = route.request().postDataJSON();
    return route.fulfill({ json: { order: { ...ready, status: 'COLLECTED' } } });
  });

  await page.goto('/staff/cafe');
  await expect(page.getByText('9876543210')).toHaveCount(0);
  await page.getByRole('button', { name: /Open order/ }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Placed')).toBeVisible();
  await sheet.getByRole('button', { name: 'Call' }).dblclick();
  await expect(sheet.getByRole('link', { name: /98765 43210/ })).toHaveAttribute(
    'href',
    'tel:9876543210',
  );
  expect(reveals).toBe(1);
  await sheet.getByRole('button', { name: 'Mark Collected' }).click();
  await expect.poll(() => collected).toEqual({ method: 'MANUAL' });
});

test('the board never renders a customer phone it was handed before a reveal', async ({ page }) => {
  await signIn(page, 'STAFF', 'READY');
  // A regression that ships the number in the list must fail here: the normal journey's fixture has none.
  const leaky = { ...orderAt('READY'), hasPhone: true, customerPhone: '91234 56789' };
  await page.route('**/api/stores/s1/orders', (route) =>
    route.fulfill({ json: { orders: [leaky] } }),
  );
  await page.goto('/staff/cafe');
  await expect(page.getByRole('button', { name: /Open order/ })).toBeVisible();
  await expect(page.getByText(/91234\s?56789/)).toHaveCount(0);
});

test('a customer cancels their order, and the page follows the server when the time is up', async ({
  page,
}) => {
  await signIn(page, 'CUSTOMER');
  let status: OrderStatus = 'PLACED';
  let refuse = true;
  await page.route('**/api/orders/o1', (route) => {
    const cancel = status === 'PLACED' ? { until: new Date().toISOString() } : null;
    return route.fulfill({ json: { order: { ...orderAt(status), timeline: [], cancel } } });
  });
  await page.route('**/api/orders/o1/cancel', (route) => {
    if (refuse)
      return route.fulfill({
        status: 409,
        json: apiError('NOT_CANCELLABLE', 'Ask at the counter.'),
      });
    status = 'CANCELLED';
    return route.fulfill({ json: { order: orderAt(status) } });
  });
  await page.goto('/orders/o1');

  const ask = page.getByRole('button', { name: 'Cancel order' });
  const sheet = page.getByRole('dialog', { name: 'Cancel this order?' });
  await ask.click();
  await sheet.getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByRole('alert')).toHaveText('Ask at the counter.');

  refuse = false;
  await ask.click();
  await sheet.getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByText('This order was cancelled.')).toBeVisible();
  await expect(ask).toHaveCount(0);
});
