import { expect, test } from '@playwright/test';

// One real order on staging after its deploy (playwright.staging.config.ts): sign in as the seeded customer, open the
// first store, add its first available item, pay through staging's fake provider (its own page, PAYMENT_PROVIDER=fake),
// and land on the placed order. It reaches the real API, database and worker, which the image and public smokes
// (scripts/ci/image-smoke.sh, deploy-smoke.sh) do not.
const email = process.env.SMOKE_EMAIL;
const password = process.env.SMOKE_PASSWORD;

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
  await page.locator('a[href^="/s/"]').first().click();
  await page.locator('a[href$="/menu"]').first().click();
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
  await page.getByRole('button', { name: /^Pay · ₹/ }).click();

  // The fake provider's page (server/src/routes/fakeGateway.routes.ts): Pay marks it paid and returns to the order,
  // whose page confirms it with the API.
  await expect(page).toHaveURL(/\/api\/fake-gateway\//, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Pay', exact: true }).click();
  await expect(page).toHaveURL(/\/orders\/[^/]+/, { timeout: 30_000 });
  await expect(page.getByText('Total paid', { exact: false })).toBeVisible({ timeout: 30_000 });
  expect(violations, 'CSP violations').toEqual([]);
});
