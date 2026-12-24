import { expect, test } from '@playwright/test';
import { mockApi, signIn } from './fixtures';

// Production's three hosts (P8 PR 05b, lib/hosts.ts), played by localhost aliases whose requests the page answers
// from the one dev server at baseURL (no browser resolves the aliases the same way, and Vite binds 127.0.0.1 on one
// machine and ::1 on another). The settings arrive the way the web image sends them, in the page's runtime-env block.
test.beforeEach(async ({ page, baseURL }) => {
  const port = new URL(baseURL ?? '').port;
  const hosts = {
    CUSTOMER_HOST: `localhost:${port}`,
    STAFF_HOST: `staff.localhost:${port}`,
    ADMIN_HOST: `admin.localhost:${port}`,
  };
  await mockApi(page);
  // Every host's page comes from the dev server, with the settings written into its runtime-env block as
  // nginx/runtime-env.sh writes them; the staff and admin aliases' other requests are answered from there too.
  const block = '<script type="application/json" id="runtime-env">{}</script>';
  await page.route(/^http:\/\/((staff|admin)\.)?localhost:\d+\/(?!api\/)/, async (route) => {
    const request = new URL(route.request().url());
    const alias = request.hostname !== 'localhost';
    if (route.request().resourceType() !== 'document') {
      if (!alias) return route.continue();
      const url = new URL(`${request.pathname}${request.search}`, baseURL).href;
      return route.fulfill({ response: await route.fetch({ url }) });
    }
    const url = new URL(`${request.pathname}${request.search}`, baseURL).href;
    const response = await route.fetch({ url });
    const html = await response.text();
    if (!html.includes(block)) throw new Error('index.html has no runtime-env block');
    await route.fulfill({
      response,
      body: html.replace(block, block.replace('{}', JSON.stringify(hosts))),
    });
  });
});

test('each section lives on its own host, and old links land there', async ({ page, baseURL }) => {
  const port = new URL(baseURL ?? '').port;
  await page.goto('/admin');
  // Signed out on that host (each keeps its own sign-in), so the page may move on to its sign-in.
  const onHost = (host: string, path: string) =>
    new RegExp(
      `^http://${host.replaceAll('.', '\\.')}:${port}(${path}|/login\\?next=${encodeURIComponent(path)})$`,
    );
  await expect(page).toHaveURL(onHost('admin.localhost', '/admin'));

  await page.goto(`http://staff.localhost:${port}/`);
  // Signed out, the staff home moves on to its sign-in. Wait for the form itself, not just the address: a page chunk cut
  // on the way (this spec's proxied requests can reset) reloads the page once by itself (PageBoundary), and a goto sent
  // before that reload lands is "interrupted by another navigation".
  await expect(page).toHaveURL(
    `http://staff.localhost:${port}/login?next=${encodeURIComponent('/staff')}`,
  );
  await expect(page.getByLabel('Email')).toBeVisible();

  await page.goto(`http://staff.localhost:${port}/s/campus-cafe`);
  await expect(page).toHaveURL(`http://localhost:${port}/s/campus-cafe`);
});

// A guard's "go home" must settle on the admin host, whose home is /admin itself: a customer signed in there once
// bounced between /admin and / until the browser throttled it, leaving a blank page.
test('an account without the role settles on the admin host instead of looping', async ({
  page,
  baseURL,
}) => {
  const port = new URL(baseURL ?? '').port;
  await signIn(page, 'CUSTOMER');
  for (const path of ['/admin', '/login']) {
    await page.goto(`http://admin.localhost:${port}${path}`);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(page).toHaveURL(`http://admin.localhost:${port}/admin`);
  }
});
