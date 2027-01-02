import { expect, test } from '@playwright/test';
import {
  apiError,
  mockApi,
  noHorizontalOverflow,
  seedCart,
  signIn,
  watchConsole,
} from './fixtures';

// The cart handoff (P7-B PR 26) on mocked answers: the WhatsApp chat's "Review and pay" link opens the cart ready to
// pay for a guest, the token leaves the address, and Pay after signing in carries the handoff.
const TOKEN = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6';
const WITH_PHONE = { phone: '9876543210' };

test('a guest opens the chat link to a ready cart, signs in, and Pay carries the handoff', async ({
  page,
}) => {
  const problems = watchConsole(page);
  await mockApi(page);
  const claims: unknown[] = [];
  await page.route('**/api/cart-handoffs/claim', (route) => {
    claims.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        handoff: {
          id: 'h1',
          store: { id: 's1', slug: 'cafe', name: 'Campus Cafe' },
          items: [{ itemId: 'i1', quantity: 2 }],
        },
      },
    });
  });

  await page.goto(`/cart#handoff=${TOKEN}`);
  await expect(page.getByText('Cold Coffee')).toBeVisible();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByRole('link', { name: /Proceed to Checkout/ })).toBeVisible();
  expect(claims).toEqual([{ token: TOKEN }]);

  // Signed up (or in) since: the cart is still there, and checkout sends where it came from.
  await signIn(page, 'CUSTOMER', 'PLACED', WITH_PHONE);
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/checkout', (route) => {
    sent.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fallback();
  });
  await page.goto('/checkout');
  await page.getByRole('button', { name: /^Pay · / }).click();
  await expect(page).toHaveURL(/\/orders\/o1$/);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ handoffId: 'h1', storeId: 's1' });
  expect(claims).toHaveLength(1);
  expect(problems).toEqual([]);
});

test('a used link says so and offers the chat again', async ({ page }) => {
  await mockApi(page);
  await page.route('**/api/cart-handoffs/claim', (route) =>
    route.fulfill({ status: 404, json: apiError('NOT_FOUND', 'Gone') }),
  );
  await page.goto(`/cart#handoff=${TOKEN}`);
  await expect(page.getByText(/used or has expired/)).toBeVisible();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByRole('button', { name: /Try again|Retry/i })).toHaveCount(0);
});

test('at 200% text, the sheet asking to replace another store’s cart keeps its title on screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await mockApi(page);
  await seedCart(page);
  await page.route('**/api/cart-handoffs/claim', (route) =>
    route.fulfill({
      json: {
        handoff: {
          id: 'h2',
          store: { id: 's2', slug: 'other', name: 'Other Cafe' },
          items: [{ itemId: 'i9', quantity: 1 }],
        },
      },
    }),
  );
  await page.goto(`/cart#handoff=${TOKEN}`);
  const sheet = page.getByRole('dialog', { name: 'Start a new cart?' });
  await expect(sheet).toBeVisible();
  await page.evaluate(async () => {
    document.documentElement.style.fontSize = '200%';
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
  });
  // It once grew past a 640px screen with no scroll: the title sat above the top edge, out of reach.
  await expect(sheet.getByRole('heading', { name: 'Start a new cart?' })).toBeInViewport();
  const box = await sheet.boundingBox();
  expect(box?.y ?? -1).toBeGreaterThanOrEqual(0);
});

// The café's chats page (P16 PR 05): the list, switching chats, and a closed chat that cannot be answered.
test('staff open the chats, switch between them, and a closed one takes no reply', async ({
  page,
}) => {
  const problems = watchConsole(page);
  await mockApi(page);
  await signIn(page, 'STAFF');
  const hours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString();
  const chat = (id: string, customerName: string, windowClosesAt: string) => ({
    id,
    customerName,
    orderId: null,
    orderToken: null,
    mode: 'STAFF',
    lastInboundAt: hours(-1),
    handedOverAt: hours(-1),
    windowClosesAt,
    lastMessage: null,
  });
  const chats = [chat('c1', 'Asha', hours(23)), chat('c2', 'Ravi', hours(-1))];
  await page.route('**/api/stores/s1/chats', (route) =>
    route.fulfill({ json: { inbox: true, chats, nextCursor: null } }),
  );
  await page.route('**/api/stores/s1/chats/*/messages', (route) =>
    route.fulfill({
      json: {
        chat: chats.find((c) => route.request().url().includes(`/${c.id}/`)),
        messages: [],
      },
    }),
  );

  await page.goto('/staff/cafe/chats');
  await page.getByRole('link', { name: /Asha/ }).click();
  await expect(page).toHaveURL(/\/staff\/cafe\/chats\/c1$/);
  await expect(page.getByLabel('Reply')).toBeEnabled();
  await page.getByRole('link', { name: 'All chats' }).click();
  await page.getByRole('link', { name: /Ravi/ }).click();
  await expect(page.getByText(/WhatsApp will not deliver a reply/)).toBeVisible();
  await expect(page.getByLabel('Reply')).toBeDisabled();
  await noHorizontalOverflow(page);
  expect(problems).toEqual([]);
});
