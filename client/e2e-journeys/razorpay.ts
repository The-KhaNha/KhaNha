// The one place that reads someone else's screen: Razorpay's test-mode checkout, which cannot carry our test ids and
// changes without notice. Kept apart so a failure here is named as Razorpay's, not ours. Netbanking is used because its
// test bank page is a plain Success/Failure pair: no card number, OTP or saved-card prompt.
import type { BrowserContext, Locator, Page } from '@playwright/test';

const STEP_MS = 30_000;
const BANK = /state bank|\bsbi\b|hdfc|icici|axis/i;

const visible = (locator: Locator, timeout: number) =>
  locator.waitFor({ state: 'visible', timeout }).then(
    () => true,
    () => false,
  );

/** Razorpay opens its test bank page as a popup, or in the same tab or frame: look everywhere for its Success button. */
async function clickSuccess(context: BrowserContext) {
  const deadline = Date.now() + 2 * STEP_MS;
  while (Date.now() < deadline) {
    for (const page of context.pages()) {
      for (const frame of page.frames()) {
        const success = frame
          .getByRole('button', { name: /^success$/i })
          .or(frame.locator('input[type="submit"][value="Success" i]'))
          .first();
        if (await success.isVisible().catch(() => false)) {
          await success.click();
          return;
        }
      }
    }
    await context.pages()[0]?.waitForTimeout(500);
  }
  throw new Error('no "Success" button appeared');
}

export async function payWithRazorpayTestMode(page: Page) {
  let step = 'opening the checkout frame';
  try {
    const checkout = page.frameLocator('iframe.razorpay-checkout-frame').first();
    const netbanking = checkout.getByText(/net\s*banking/i).first();

    step = 'the contact step or the payment methods';
    const phone = checkout.locator('input[type="tel"]').first();
    await netbanking.or(phone).first().waitFor({ timeout: STEP_MS });
    // The contact modal sits over the method list, which counts as visible behind it: ask for the modal itself (it can
    // pop up a moment after the list), never infer it from the list.
    if (await visible(phone, 3000)) {
      if ((await phone.inputValue()) === '') await phone.fill('9000090000');
      await checkout
        .getByRole('button', { name: /continue|proceed/i })
        .first()
        .click();
    }

    step = 'choosing Netbanking';
    await netbanking.click({ timeout: STEP_MS });

    step = 'choosing a test bank';
    await checkout.getByText(BANK).first().click({ timeout: STEP_MS });

    // Some versions submit on the bank itself, others have a pay button under the list.
    step = 'the pay button';
    const pay = checkout.getByRole('button', { name: /pay|continue|proceed/i }).first();
    if (await visible(pay, 3000)) await pay.click();

    step = 'the test bank page';
    await clickSuccess(page.context());
  } catch (cause) {
    throw new Error(
      `Razorpay's test checkout could not be driven at "${step}". This is Razorpay's screen, not KhaNha's: check the ` +
        `failure screenshot, and update client/e2e-journeys/razorpay.ts if they changed it.`,
      { cause },
    );
  }
}
