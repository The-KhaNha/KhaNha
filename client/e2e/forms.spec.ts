import { expect, test, type Page } from '@playwright/test';
import type { Role, User } from '../src/types/api';
import { STANDARD_POLICY } from '../src/test/fixtures';
import { CART_LINE, mockApi, mockSupabaseToken, seedCart, signIn } from './fixtures';

test.beforeEach(async ({ page }) => mockApi(page));

// Each form checks a field when it loses focus, and pressing the submit button takes that focus. A blur that hid an
// error line moved everything below it up between press and release, so the press landed past the button and nothing
// was sent: a Pay that silently did nothing. An error may appear on blur; only an edit removes it. An error that
// appeared moved the button down the same way, so pressing a submit button leaves the focus in the field (Button.tsx).
const FORMS: {
  path: string;
  role?: Role;
  submit: string | RegExp;
  /** The request a press sends. */
  sends: string;
  /** `name` is the API's field, for a form that shows the server's field errors on the field. */
  field: { label: string; name?: string; bad: string; good: string };
  fill: Record<string, string>;
}[] = [
  {
    path: '/checkout',
    role: 'CUSTOMER',
    submit: /^Pay · /,
    sends: '**/api/checkout',
    field: { label: 'Phone', name: 'customerPhone', bad: '12', good: '98765 43210' },
    fill: {},
  },
  {
    path: '/register',
    submit: 'Create account',
    sends: '**/api/auth/register',
    field: { label: 'Email', name: 'email', bad: 'anishka@', good: 'anishka@example.com' },
    fill: { Name: 'Anishka', Phone: '98765 43210', Password: 'test1234' },
  },
  {
    path: '/login',
    submit: 'Sign in',
    sends: '**/auth/v1/token**',
    field: { label: 'Email', bad: 'anishka@', good: 'anishka@example.com' },
    fill: { Password: 'test1234' },
  },
  {
    path: '/forgot-password',
    submit: 'Send code',
    sends: '**/auth/v1/recover**',
    field: { label: 'Email', bad: 'anishka@', good: 'anishka@example.com' },
    fill: {},
  },
];

/** Opens the form with every field valid; the returned list grows by one per request a press sends. */
async function openForm(page: Page, form: (typeof FORMS)[number]): Promise<string[]> {
  if (form.role) await signIn(page, form.role);
  await seedCart(page);
  const sent: string[] = [];
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  await page.route(form.sends, (route) => {
    const method = route.request().method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (method !== 'POST') return route.fallback();
    sent.push(form.path);
    return route.fulfill({
      status: 400,
      headers: cors,
      json: {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'The server refused this value.',
          ...(form.field.name && { details: { field: form.field.name } }),
        },
      },
    });
  });
  await page.goto(form.path);
  for (const [label, value] of Object.entries(form.fill)) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await page.getByLabel(form.field.label, { exact: true }).fill(form.field.good);
  return sent;
}

/** Low on the button, where a thumb often lands: any jump up under it loses the press, not only a big one. */
async function pressLow(page: Page, form: (typeof FORMS)[number]): Promise<void> {
  const submit = page.getByRole('button', { name: form.submit });
  const box = await submit.boundingBox();
  await submit.click({ position: { x: 24, y: (box?.height ?? 44) - 6 } });
}

for (const form of FORMS) {
  test(`${form.path}: a field fixed in place, then a press on submit, sends`, async ({ page }) => {
    const sent = await openForm(page, form);
    const field = page.getByLabel(form.field.label, { exact: true });
    await field.fill(form.field.bad);
    await pressLow(page, form);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(sent, 'nothing sent while the field is invalid').toEqual([]);
    // Fixed without leaving the field: the press that follows is what blurs it.
    await field.fill(form.field.good);
    await pressLow(page, form);
    await expect.poll(() => sent.length).toBe(1);
  });

  test(`${form.path}: a press on submit straight from an empty field reaches the form`, async ({
    page,
  }) => {
    await openForm(page, form);
    await page.evaluate(() =>
      document.addEventListener('submit', () => (document.title = 'submitted'), true),
    );
    const field = page.getByLabel(form.field.label, { exact: true });
    await field.fill('');
    // High on the button: the error line that a blur would add pushes it down, out from under the press.
    await page.getByRole('button', { name: form.submit }).click({ position: { x: 24, y: 6 } });
    await expect(page).toHaveTitle('submitted');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
  });

  if (form.field.name) {
    test(`${form.path}: after the server refuses a field, pressing submit again sends again`, async ({
      page,
    }) => {
      const sent = await openForm(page, form);
      await pressLow(page, form);
      // The form shows the refusal on the field and moves focus there, as it does for a phone the server rejects.
      await expect(page.getByText('The server refused this value.')).toBeVisible();
      await expect(page.getByLabel(form.field.label, { exact: true })).toBeFocused();
      await pressLow(page, form);
      await expect.poll(() => sent.length).toBe(2);
    });
  }
}

// A cart kept from before a price change shows the old price. Pay sends that price, so the server refuses the order
// (PRICE_CHANGED) instead of charging the new one, and the cart shows the new price before the next Pay.
test('a stale persisted cart: Pay sends the price it shows, and a refusal shows the new price', async ({
  page,
}) => {
  await signIn(page, 'CUSTOMER');
  await seedCart(page, { ...CART_LINE, unitPrice: 100 });
  const bodies: unknown[] = [];
  await page.route('**/api/checkout', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    bodies.push(route.request().postDataJSON());
    return route.fulfill({
      status: 409,
      json: {
        error: {
          code: 'PRICE_CHANGED',
          message: 'The price of Cold Coffee just changed to ₹120. Please review your order.',
        },
      },
    });
  });
  await page.goto('/checkout');
  await page.getByLabel('Phone', { exact: true }).fill('98765 43210');
  await page.getByRole('button', { name: /^Pay · ₹200/ }).click();

  await expect(page.getByText('The price of Cold Coffee just changed to ₹120.')).toBeVisible();
  expect(bodies).toEqual([
    expect.objectContaining({
      items: [{ menuItemId: 'i1', quantity: 2, expectedUnitPrice: 100 }],
    }),
  ]);
  await expect(page.getByRole('button', { name: /^Pay · ₹240/ })).toBeEnabled();
});

// Pay waits for the wait quote (P6.1). When the quote cannot be had the page says so and offers a retry in place, and
// Pay turns on once a retry lands.
test('checkout: a failed wait quote offers a retry, and Pay turns on when it recovers', async ({
  page,
}) => {
  await signIn(page, 'CUSTOMER');
  await seedCart(page);
  let asked = 0;
  await page.route('**/api/checkout/quote', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    asked += 1;
    if (asked === 1)
      return route.fulfill({
        status: 503,
        json: { error: { code: 'SERVICE_UNAVAILABLE', message: 'Try again in a moment.' } },
      });
    return route.fulfill({
      json: {
        quote: {
          total: 240,
          etaMinutes: { low: 12, high: 15 },
          cancellationPolicy: STANDARD_POLICY,
        },
      },
    });
  });
  await page.goto('/checkout');
  await expect(page.getByText("We couldn't check the wait.")).toBeVisible();
  await expect(page.getByRole('button', { name: /^Pay · / })).toBeDisabled();
  await page.getByRole('button', { name: 'Try Again' }).click();
  await expect(page.getByText('Ready in ~12–15 min')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Pay · / })).toBeEnabled();
});

// A guest at checkout who tries to sign in with an email that has no account is offered sign-up in one tap, with the
// email already typed and the cart still whole when they land back (P7-B.6).
for (const width of [360, 1280]) {
  test(`${width}px: an unknown email on sign-in leads to sign-up and back to the full cart`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const user: User = {
      id: 'u9',
      name: 'Ravi',
      email: 'ravi@example.com',
      emailVerified: true,
      phone: '9876543210',
      role: 'CUSTOMER',
      createdAt: new Date().toISOString(),
      memberships: [],
      ownedBrands: [],
    };
    await seedCart(page);
    await mockSupabaseToken(page, user);
    // Registered after the token mock, so it answers first: the first sign-in is the unknown email.
    let refused = false;
    await page.route('**/auth/v1/token**', (route) => {
      if (refused || route.request().method() !== 'POST') return route.fallback();
      refused = true;
      return route.fulfill({
        status: 400,
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
        json: { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' },
      });
    });
    let registered: unknown = null;
    await page.route('**/api/auth/register', (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      registered = route.request().postDataJSON();
      return route.fulfill({ status: 201, json: { user } });
    });

    await page.goto('/checkout');
    await expect(
      page.getByRole('heading', { name: 'Sign in or create an account to place your order' }),
    ).toBeVisible();
    await page.getByLabel('Email', { exact: true }).fill(user.email);
    await page.getByLabel('Password', { exact: true }).fill('test1234');
    await page.getByRole('button', { name: 'Sign in' }).click();

    const create = page.getByRole('link', { name: 'New here? Create an account' });
    await expect(page.getByRole('alert')).toContainText('Incorrect email or password.');
    const box = await create.boundingBox();
    expect(box?.height ?? 0, 'a full tap target').toBeGreaterThanOrEqual(44);
    await create.click();

    await expect(page).toHaveURL(/\/register\?next=%2Fcheckout$/);
    expect(page.url(), 'the email is never in the address').not.toContain('ravi');
    await expect(page.getByLabel('Email', { exact: true })).toHaveValue(user.email);
    await page.getByLabel('Name', { exact: true }).fill(user.name);
    await page.getByLabel('Phone', { exact: true }).fill('98765 43210');
    await page.getByLabel('Password', { exact: true }).fill('test1234');
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page).toHaveURL(/\/checkout$/);
    expect(registered).toMatchObject({
      email: user.email,
      name: user.name,
      // The country picker's code joins the number (P15).
      phone: '+919876543210',
    });
    await expect(page.getByText('Cold Coffee')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Pay · ₹240/ })).toBeEnabled();
  });
}

test('reading the policies from the sign-up form keeps what was typed, the password too', async ({
  page,
}) => {
  await page.goto('/register');
  await page.getByLabel('Name').fill('Anishka');
  await page.getByLabel('Password', { exact: true }).fill('test1234');
  const opened = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'policies' }).click();
  await expect(await opened).toHaveURL(/\/policies$/);
  await expect(page.getByLabel('Name')).toHaveValue('Anishka');
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('test1234');
});
