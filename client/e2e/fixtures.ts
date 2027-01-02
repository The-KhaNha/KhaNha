import { expect, type Page } from '@playwright/test';
import fallbacks from '../src/config/fallbacks.json' with { type: 'json' };
import type {
  ManagedStore,
  Config,
  MenuItem,
  MenuResponse,
  Order,
  OrderStatus,
  Role,
  Store,
  User,
} from '../src/types/api';
import { STANDARD_POLICY } from '../src/test/fixtures';

// The fixtures and mocks the e2e specs share. Every API call is mocked: the specs check the client alone (layout,
// hydration, the cart), so they need no backend and run the same on a laptop and in CI.

/** The web font's files (src/index.css @font-face, self-hosted): a test that blocks or holds the font routes these. */
export const WEB_FONT = /\/plus-jakarta-sans-[a-z]+(-[\w-]+)?\.woff2(\?.*)?$/;

export const store: Store = {
  id: 's1',
  slug: 'cafe',
  brand: { id: 'b1', name: 'Cafe', slug: 'cafe' },
  area: null,
  address: null,
  name: 'Campus Cafe',
  tagline: 'Coffee and toasties by the quad',
  description: 'Order ahead and skip the queue.',
  imageUrl: '/images/cafe-cover.jpg',
  isOpen: true,
  openState: 'OPEN',
  nextChangeAt: null,
  openLabel: null,
  prepTimeMinMinutes: 10,
  prepTimeMaxMinutes: 15,
  etaMinutes: { low: 10, high: 15 },
  pickupWindowMinutes: 30,
  cancellationPolicy: STANDARD_POLICY,
  whatsapp: null,
  allowOrderNotes: true,
  timezone: 'Asia/Kolkata',
  rating: null,
};

const item = (overrides: Partial<MenuItem>): MenuItem => ({
  id: 'i1',
  category: 'Coffee',
  name: 'Cold Coffee',
  description: 'Creamy chilled coffee',
  price: 120,
  diet: null,
  imageUrl: '/images/cold-coffee.jpg',
  isAvailable: true,
  isPopular: true,
  sortOrder: 1,
  stockQuantity: null,
  preorder: null,
  likedPercent: null,
  ...overrides,
});

const items = [
  item({}),
  item({
    id: 'i2',
    name: 'Cheese Toast',
    category: 'Snacks',
    price: 90,
    isPopular: false,
    sortOrder: 2,
  }),
];

export const menu: MenuResponse = {
  rules: { maxQuantityPerItem: 10, lowStockThreshold: 5 },
  store,
  popular: items.filter((i) => i.isPopular),
  categories: [
    { name: 'Coffee', items: [items[0]!] },
    { name: 'Snacks', items: [items[1]!] },
  ],
};

export const config: Config = { serverVersion: '0.0.0', ...fallbacks };

/** What GET /api/stores sends for a store. */
export const summary = ({ id, slug, name, tagline, imageUrl, area, brand, ...open }: Store) => ({
  id,
  slug,
  name,
  tagline,
  imageUrl,
  area,
  brand,
  isOpen: open.isOpen,
  openState: open.openState,
  nextChangeAt: open.nextChangeAt,
  openLabel: open.openLabel,
  rating: open.rating,
  tags: [] as string[],
  location: null,
  popularity: 0 as const,
});

/** A store as GET /stores/:storeId/manage answers it (any status). */
export const managed = (s: Store, over: Partial<ManagedStore> = {}): ManagedStore => ({
  id: s.id,
  slug: s.slug,
  name: s.name,
  status: 'ACTIVE',
  isTemplate: false,
  area: s.area,
  address: s.address,
  contactPhone: null,
  supportWhatsappNumber: null,
  whatsappNumber: null,
  whatsappChatUrl: null,
  tagline: s.tagline,
  description: s.description,
  imageUrl: s.imageUrl,
  createdAt: '2026-11-01T00:00:00Z',
  tags: [],
  location: null,
  ...over,
});

const hoursAnswer = {
  timezone: 'Asia/Kolkata',
  hours: [{ dayOfWeek: 1, opensAt: '09:00', closesAt: '17:00' }],
  exceptions: [],
};

/** The error envelope the API sends, so a spec that hits a refusal reads what the real client would. */
export const apiError = (code: string, message: string) => ({ error: { code, message } });

export async function mockApi(page: Page): Promise<void> {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const reads: Record<string, unknown> = {
      '/api/config': config,
      '/api/stores': { stores: [summary(store)] },
      '/api/stores/cafe': { store },
      // The order page reads its store by id (WhatsAppAsk).
      '/api/stores/s1': { store },
      '/api/stores/cafe/menu': menu,
      '/api/stores/s1/stock': {
        items: items.map((i, n) => ({
          ...i,
          stockQuantity: [12, 3][n] ?? null,
          isEnabled: true,
          archivedAt: null,
        })),
        lowStockThreshold: 5,
      },
      '/api/stores/s1/settings': {
        settings: {
          maxQuantityPerItem: 10,
          lowStockThreshold: 5,
          staffOrderListLimit: 100,
          lastOrderMinutesBeforeClose: 0,
          etaBaseMinutes: 15,
          etaExtraItemMinutes: 1,
          etaParallelOrders: 2,
          etaQueueMinutes: 3,
          etaBufferMinutes: 3,
          etaMaxMinutes: 90,
          prepGroupMinutes: 5,
          whatsappInboxEnabled: true,
          staffCanEditStock: true,
          bannerAutoOff: [],
        },
      },
      '/api/stores/s1/announcements': { announcements: [] },
      // The staff board's WhatsApp inbox (whatsapp_chat): on, and no chat handed to the staff.
      '/api/stores/s1/chats': { inbox: true, chats: [] },
      // The menu editor's list (every item, with its own switch).
      '/api/stores/s1/menu-items': {
        items: items.map((i) => ({ ...i, isEnabled: true, archivedAt: null })),
      },
      '/api/stores/s1/modifier-groups': { groups: [], itemGroupIds: {} },
      // The manage screen reads its own store and hours at any status (GET /manage, /manage/hours).
      '/api/stores/s1/manage': { store: managed(store), brand: store.brand, missing: [] },
      // The flags for this store and caller (P6.4): the site-wide ones, unless a spec says otherwise.
      '/api/stores/s1/features': { features: config.features },
      // Pre-orders are on (P7-B G6a): the board reads the open runs; none unless a spec says otherwise.
      '/api/stores/s1/order-window-runs': { runs: [] },
      '/api/stores/s1/hours': hoursAnswer,
      '/api/stores/s1/manage/hours': hoursAnswer,
    };
    // The checkout page asks for the wait before Pay turns on (P6.1); the cart is the seeded 2 x Cold Coffee.
    if (path === '/api/checkout/quote' && route.request().method() === 'POST')
      return json({
        quote: {
          total: 240,
          etaMinutes: { low: 12, high: 15 },
          pickupWindowMinutes: 30,
          cancellationPolicy: STANDARD_POLICY,
        },
      });
    if (!(path in reads)) return json(apiError('NOT_FOUND', `No route matches ${path}.`), 404);
    // Every default answer is a read: a write reaching it means a spec forgot to mock its own route, and a 200 here
    // would let the spec pass on a request nobody answered.
    if (route.request().method() !== 'GET')
      return json(
        apiError('METHOD_NOT_ALLOWED', `${route.request().method()} ${path} is not mocked.`),
        405,
      );
    return json(reads[path]);
  });
}

// Chromium's own network log when the host's network changes under it (WSL's mirrored networking re-syncs eth0 every
// 20-40 s): the browser cancels requests in flight and logs this line itself. No app code can produce it, and the
// app's recovery from such a cut is e2e/network-switch.spec.ts's job, so it is not an app error here.
const HOST_NETWORK_CHANGE = 'Failed to load resource: net::ERR_NETWORK_CHANGED';

/** A page's code as the dev server serves it (`/src/pages/Order.tsx`) and as a build does (`/assets/Order-<hash>.js`). */
export const pageChunk = (name: string) =>
  new RegExp(`/(src/pages/${name}\\.tsx|assets/${name}-[\\w-]+\\.js)(\\?.*)?$`);

export function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && msg.text() !== HOST_NETWORK_CHANGE)
      problems.push(`console.error: ${msg.text()}`);
  });
  return problems;
}

export async function noHorizontalOverflow(page: Page): Promise<void> {
  const [scrollWidth, innerWidth] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  expect(scrollWidth, 'page must not scroll sideways').toBeLessThanOrEqual(innerWidth);
}

export const CART_LINE = {
  menuItemId: 'i1',
  name: 'Cold Coffee',
  unitPrice: 120,
  imageUrl: '/images/cold-coffee.jpg',
  quantity: 2,
  maxQuantity: null,
};

/**
 * Persists a cart holding `line`, as an earlier visit would have left it: once per tab, so a full page load later in
 * the spec (the trip to the payment page and back, P5.3) finds the cart as the app left it, not seeded again.
 */
export async function seedCart(page: Page, line: typeof CART_LINE = CART_LINE): Promise<void> {
  const state = { lines: [line], storeId: store.id, storeSlug: store.slug, storeName: store.name };
  await page.addInitScript((state) => {
    if (sessionStorage.getItem('e2e_cart_seeded')) return;
    sessionStorage.setItem('e2e_cart_seeded', '1');
    localStorage.setItem('khanha_cart', JSON.stringify({ state, version: 2 }));
  }, state);
}

/**
 * Answers Supabase Auth's token endpoint (password and refresh grants) as `user`, with expiry stamped on the real
 * clock, as the server would. Returns the POSTs it answered.
 */
export async function mockSupabaseToken(page: Page, user: User): Promise<string[]> {
  const posts: string[] = [];
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user } }));
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  await page.route('**/auth/v1/token**', (route) => {
    if (route.request().method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers: cors });
    posts.push(route.request().url());
    return route.fulfill({
      headers: cors,
      json: {
        access_token: 'e2e',
        refresh_token: 'e2e',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: {
          id: user.id,
          aud: 'authenticated',
          email: user.email,
          app_metadata: {},
          user_metadata: {},
        },
      },
    });
  });
  return posts;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** True for the body of POST /orders as the client builds it: lines of { menuItemId, quantity } and an idempotencyKey. */
/** What the real server validates first: a body the client never builds is a 400, not a checkout. */
export function isCheckoutInput(body: unknown): boolean {
  return (
    isRecord(body) &&
    typeof body.idempotencyKey === 'string' &&
    body.idempotencyKey !== '' &&
    Number.isInteger(body.policyVersion) &&
    Array.isArray(body.items) &&
    body.items.length > 0 &&
    body.items.every(
      (line) =>
        isRecord(line) && typeof line.menuItemId === 'string' && Number.isInteger(line.quantity),
    )
  );
}

// The board's commands (P6.4) and the status each one moves an order to.
const COMMAND_STATUS: Record<string, OrderStatus> = {
  start: 'PREPARING',
  ready: 'READY',
  cancel: 'CANCELLED',
  collect: 'COLLECTED',
};

/**
 * Signs the page in as `role` without a backend: the persisted auth store, a supabase-js session that is not near
 * expiry (so it makes no network call; the key's `127` is the host in the tracked client/.env.development) and a
 * fresh activity stamp. /api/auth/me and the order endpoints answer with fixtures.
 */
export async function signIn(
  page: Page,
  role: Role,
  status: OrderStatus = 'PLACED',
  account: Partial<User> = {},
): Promise<void> {
  const now = new Date().toISOString();
  const user: User = {
    id: 'u1',
    name: 'Anishka',
    email: 'a@example.com',
    emailVerified: true,
    phone: null,
    role,
    createdAt: now,
    // The staff board is per store: a staff account works at the fixture store.
    memberships:
      role === 'STAFF'
        ? [{ storeId: store.id, storeSlug: store.slug, storeName: store.name, role: 'STAFF' }]
        : [],
    ownedBrands: [],
    ...account,
  };
  const order: Order = {
    id: 'o1',
    orderNumber: 1042,
    status,
    paymentStatus: 'PAID',
    total: 240,
    customerName: user.name,
    hasPhone: false,
    note: 'Less sugar, please',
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
  // The one order these mocks know, as a checkout moves it (P5.3): GET answers it as it is now.
  let current = order;
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user } }));
  // A signed-in page reads the inbox: unanswered, the real API's 401 signed the test out to /login mid-measure.
  // `**`: the read mark POSTs to /notifications/read, which a single `*` (not across a slash) misses.
  await page.route('**/api/me/notifications**', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { notifications: [], nextCursor: null } })
      : route.fulfill({ status: 204 }),
  );
  // A checkout waits for payment; its "payment page" is the app's own order page, as if the provider sent the browser
  // straight back, so the return, the confirm and the cart's clearing run as they do after a real payment page.
  await page.route('**/api/checkout', (route) => {
    const body: unknown = route.request().postDataJSON();
    if (route.request().method() !== 'POST' || !isCheckoutInput(body))
      return route.fulfill({
        status: 400,
        json: apiError('VALIDATION_ERROR', 'The checkout body is not what the client sends.'),
      });
    current = {
      ...order,
      status: 'PENDING_PAYMENT',
      paymentStatus: 'PENDING',
      holdExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      payment: { state: 'CREATED', provider: 'fake' },
      pickup: null,
    };
    return route.fulfill({
      status: 201,
      json: {
        order: current,
        payment: {
          provider: 'fake',
          session: { mode: 'redirect', url: `/orders/${order.id}` },
          expiresAt: current.holdExpiresAt,
        },
      },
    });
  });
  await page.route(/\/api\/(stores\/s1\/)?orders/, (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (method === 'GET')
      return route.fulfill({
        json: /\/orders$/.test(path) ? { orders: [current] } : { order: current },
      });
    // Back from the payment page: the provider was paid, so the order is placed (a spec routes it otherwise).
    if (method === 'POST' && path === `/api/orders/${order.id}/payment/confirm`) {
      current = { ...order, payment: { state: 'PAID', provider: 'fake' } };
      return route.fulfill({ json: { order: current } });
    }
    const command = COMMAND_STATUS[path.split('/').pop() ?? ''];
    if (method === 'POST' && command)
      return route.fulfill({ json: { order: { ...order, status: command } } });
    return route.fulfill({
      status: 405,
      json: apiError('METHOD_NOT_ALLOWED', `${method} ${path} is not mocked.`),
    });
  });
  await page.addInitScript((user) => {
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem(
      'khanha_auth',
      JSON.stringify({ state: { user, token: 'e2e' }, version: 0 }),
    );
    localStorage.setItem('khanha_last_active', String(Date.now()));
    localStorage.setItem(
      'sb-127-auth-token',
      JSON.stringify({
        access_token: 'e2e',
        refresh_token: 'e2e',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: expiresAt,
        user: {
          id: user.id,
          aud: 'authenticated',
          email: user.email,
          app_metadata: {},
          user_metadata: {},
        },
      }),
    );
  }, user);
}

/**
 * After a sheet closes, its own history.back() is still landing for a moment (useBackToClose), and a page.goto in
 * that moment is aborted (net::ERR_ABORTED). A person never navigates that fast; a test must wait for it.
 */
export async function sheetHistorySettled(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const state = window.history.state as { fpSheet?: number } | null;
    return !state || state.fpSheet === undefined;
  });
}
