import { expect, test } from '@playwright/test';

// One real checkout on staging after its deploy (playwright.staging.config.ts): sign in as the seeded customer, open the
// seeded store, add its first available item and pay. It reaches the real API, database and payment provider, which the
// image and public smokes (scripts/ci/image-smoke.sh, deploy-smoke.sh) do not. With the fake provider
// (PAYMENT_PROVIDER=fake, its own page) it pays and lands on the placed order. With Razorpay (test mode, since
// 24 December 2026) it stops once Razorpay's popup is open: the checkout made a real test-mode order with staging's
// keys, and the CSP let the popup load.
// ponytail: Razorpay's popup is not driven (its UI is Razorpay's and changes unannounced); the paid path there is the
// manual test-mode runs and the adapter's contract suite. Drive it here if a test-mode regression ever slips past them.
const email = process.env.SMOKE_EMAIL;
const password = process.env.SMOKE_PASSWORD;
// The seeded store by name, never the list's first: staging gains stores people try things on (one whose dishes were all
// switched off sorted first on 28 December 2026 and failed every deploy's smoke). Not `campus-cafe`: the staging journeys
// pause that one (store-writes.spec.ts), and a journey killed mid-pause would fail this smoke for up to 15 minutes.
const store = 'brew-lane-north-gate';

test('a customer places an order on a phone', async ({ page }) => {
  // A skip would let the browser job finish green without placing an order, so a missing secret fails it.
  if (!email || !password) {
    throw new Error(
      'SMOKE_EMAIL and SMOKE_PASSWORD are the seeded customer (the staging Environment); set both.',
    );
  }

  // The web image's CSP is enforcing: a violation here is a feature the hosted policy breaks (its Supabase or bucket
  // host missing), named outright instead of surfacing as a sign-in or upload that silently fails.
  const violations: string[] = [];
  await page.exposeFunction('reportCspViolation', (v: string) => violations.push(v));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { reportCspViolation: (v: string) => void }).reportCspViolation(
        `${e.effectiveDirective} ${e.blockedURI} on ${location.pathname}`,
      );
    });
  });

  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto('/');
  await page.locator(`a[href="/s/${store}"]`).first().click();
  await page.locator(`a[href="/s/${store}/menu"]`).first().click();
  await page
    .getByRole('button', { name: /^Add .+ to cart$/ })
    .first()
    .click();

  await page.goto('/cart');
  await page
    .getByRole('link', { name: 'Proceed to Checkout' })
    .or(page.getByRole('button', { name: 'Proceed to Checkout' }))
    .first()
    .click();
  await expect(page).toHaveURL(/\/checkout/);
  const phone = page.getByLabel('Phone', { exact: true });
  if ((await phone.inputValue()) === '') await phone.fill('98765 43210');
  // "Place order" once the quote says the store is paid at the counter (pay_at_counter, #434), else "Pay".
  await page.getByRole('button', { name: /^(Pay|Place order) · ₹/ }).click();

  // The fake provider's page (server/src/routes/fakeGateway.routes.ts), or Razorpay's popup (an iframe checkout.js
  // puts over the checkout, served from a razorpay.com host): whichever the deployment's provider opens.
  const razorpay = page
    .locator('iframe.razorpay-checkout-frame, iframe[src*="razorpay.com"]')
    .first();
  // Or neither: with the staging-only pay_at_counter flag on (#434) the order is placed unpaid and opens at once.
  const atCounter = page.getByText('To pay at pickup');
  await expect(
    razorpay.or(page.getByRole('button', { name: 'Pay', exact: true })).or(atCounter),
  ).toBeVisible({ timeout: 30_000 });
  if (await atCounter.isVisible()) {
    await expect(page).toHaveURL(/\/orders\/[^/]+/);
    expect(violations, 'CSP violations').toEqual([]);
    return;
  }
  if (await razorpay.isVisible()) {
    // Give the popup time to load its own scripts, so a CSP origin it still lacks is reported below.
    await expect(razorpay.contentFrame().locator('body')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(3000);
    expect(violations, 'CSP violations').toEqual([]);
    return;
  }
  // The fake: Pay marks it paid and returns to the order, whose page confirms it with the API.
  await expect(page).toHaveURL(/\/api\/fake-gateway\//);
  await page.getByRole('button', { name: 'Pay', exact: true }).click();
  await expect(page).toHaveURL(/\/orders\/[^/]+/, { timeout: 30_000 });
  await expect(page.getByText('Total paid', { exact: false })).toBeVisible({ timeout: 30_000 });
  expect(violations, 'CSP violations').toEqual([]);
});
