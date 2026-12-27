// A manager looks through every section of Manage. Read-only: it follows the tabs and changes nothing.
import { expect, test } from '@playwright/test';
import { STORE_SLUG, signIn, watchContext } from './support';

test('a manager opens every section of Manage', async ({ page, context }) => {
  const problems: string[] = [];
  await watchContext(context, problems);
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`Console: ${m.text()} on ${page.url()}`);
  });
  const inFlight = new Set<unknown>();
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/')) inFlight.add(r);
  });
  page.on('requestfinished', (r) => inFlight.delete(r));
  page.on('requestfailed', (r) => inFlight.delete(r));
  page.on('response', (r) => {
    if (r.status() >= 500) problems.push(`${r.status()} from ${r.url()}`);
  });

  const root = `/staff/${STORE_SLUG}/manage`;
  await page.goto('/staff');
  await signIn(page, 'MANAGER');
  await page.goto(root);
  // The tabs' own hook: the bottom bar's Manage link shares their address and renders before them.
  const links = page.getByTestId('journey-manage-tab');
  await expect(links.first()).toBeVisible();
  const sections = [
    ...new Set(await links.evaluateAll((all) => all.map((a) => a.getAttribute('href')!))),
  ];
  expect(sections.length, 'Manage shows its sections').toBeGreaterThan(3);

  for (const href of sections) {
    await test.step(href, async () => {
      await page.locator(`nav a[href="${href}"]`).last().click();
      await expect(page).toHaveURL(new RegExp(`${href}$`));
      // The section's chunk and its reads start after the click: give them a moment, then wait them out.
      await page.waitForTimeout(1000);
      await expect.poll(() => inFlight.size, { message: `${href} never settled` }).toBe(0);
      await expect(page.locator('[aria-busy="true"]'), `${href} still loading`).toHaveCount(0);
      await expect(page.getByTestId('journey-error-state'), `${href} failed`).toHaveCount(0);
    });
  }

  expect(problems, 'errors while touring Manage').toEqual([]);
});
