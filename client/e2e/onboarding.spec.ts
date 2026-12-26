import { expect, test } from '@playwright/test';
import type { FeatureFlag } from '../src/types/api';
import { mockApi, noHorizontalOverflow, signIn } from './fixtures';

test('an admin creates a restaurant and gets its owner link', async ({ page }) => {
  await mockApi(page);
  await signIn(page, 'ADMIN');
  const brands: unknown[] = [];
  const posted: unknown[] = [];
  // Registered after mockApi, so these win.
  await page.route('**/api/admin/settings', (route) =>
    route.fulfill({
      json: {
        settings: {
          customerOrderHistoryLimit: 20,
          maxLinesPerOrder: 30,
          orderPollMs: 4000,
          ordersPollMs: 8000,
          staffBoardPollMs: 4000,
          clientErrorSamplePercent: 100,
          minClientVersion: '0.0.0',
          updatedAt: '2026-09-27T00:00:00Z',
        },
      },
    }),
  );
  await page.route('**/api/admin/brands', (route) => {
    if (route.request().method() === 'POST') {
      posted.push(route.request().postDataJSON());
      const brand = {
        id: 'b9',
        name: 'Chai Point',
        slug: 'chai-point',
        createdAt: new Date().toISOString(),
        branchCount: 0,
        owner: null,
        invite: null,
      };
      brands.push(brand);
      return route.fulfill({ status: 201, json: { brand } });
    }
    return route.fulfill({ json: { brands } });
  });
  await page.route('**/api/admin/brands/b9/invites', (route) => {
    posted.push(route.request().postDataJSON());
    const invite = {
      id: 'i9',
      email: 'owner@example.com',
      expiresAt: '2030-01-01T00:00:00Z',
      createdAt: '',
    };
    // The list reload must show the open invite, as the real API would.
    const stored = brands.find((b) => (b as { id: string }).id === 'b9') as { invite: unknown };
    stored.invite = invite;
    return route.fulfill({ status: 201, json: { token: 'tok-e2e', invite } });
  });

  await page.goto('/admin/restaurants');
  await expect(page.getByText('No restaurants yet')).toBeVisible();
  await noHorizontalOverflow(page);
  // The create form waits behind its button, so the list leads on a phone.
  await page.getByRole('button', { name: 'New restaurant' }).click();
  await page.getByLabel('Restaurant name').fill('Chai Point');
  await page.getByLabel('Owner email').fill('owner@example.com');
  await page.getByRole('button', { name: 'Create and get link' }).click();

  await expect(page.getByText(/\/join\/owner#tok-e2e$/)).toBeVisible();
  await expect(page.getByText(/Invite open for owner@example\.com/)).toBeVisible();
  await expect(page.getByRole('button', { name: /New link/ })).toBeVisible();
  expect(posted).toEqual([{ name: 'Chai Point' }, { email: 'owner@example.com' }]);
  await noHorizontalOverflow(page);
});

test('an admin turns a feature off from a phone, after being told what stops', async ({ page }) => {
  await mockApi(page);
  await signIn(page, 'ADMIN');
  let flag: FeatureFlag = {
    key: 'notifications_push',
    description: 'Order updates on the phone. When off, updates show only inside the app.',
    enabled: true,
    clientVisible: true,
    rules: { storeIds: ['s1'] },
    supportedRules: [],
    updatedAt: '2026-12-16T10:00:00Z',
    updatedBy: null,
    updatedByName: null,
  };
  const sent: unknown[] = [];
  await page.route('**/api/admin/flags', (route) => route.fulfill({ json: { flags: [flag] } }));
  await page.route('**/api/admin/flags/notifications_push', (route) => {
    const body = route.request().postDataJSON() as { enabled: boolean };
    sent.push(body);
    flag = { ...flag, ...body, updatedBy: 'u1', updatedByName: 'Asha' };
    return route.fulfill({ json: { flag } });
  });

  await page.goto('/admin/flags');
  const toggle = page.getByRole('switch', { name: 'Phone notifications' });
  await toggle.click();
  const sheet = page.getByRole('dialog', { name: 'Turn off Phone notifications?' });
  await expect(sheet.getByText(/updates show only inside the app/)).toBeVisible();
  await noHorizontalOverflow(page);
  await sheet.getByRole('button', { name: 'Turn off' }).click();
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText(/Changed by Asha/)).toBeVisible();
  expect(sent).toEqual([{ enabled: false }]);
  await noHorizontalOverflow(page);
});

test('an admin moves through the console on a phone: hub, a section, back', async ({ page }) => {
  await mockApi(page);
  await signIn(page, 'ADMIN');
  await page.route('**/api/admin/settings', (route) =>
    route.fulfill({ json: { settings: { updatedAt: '2026-09-27T00:00:00Z' } } }),
  );
  const filed = new Date(Date.now() - 5 * 3_600_000).toISOString();
  await page.route('**/api/admin/complaints?status=open', (route) =>
    route.fulfill({ json: { complaints: [{ id: 'c1', status: 'OPEN', createdAt: filed }] } }),
  );
  await page.route('**/api/admin/flags', (route) => route.fulfill({ json: { flags: [] } }));

  await page.goto('/admin');
  const sections = page.getByRole('navigation', { name: 'Admin sections' });
  await expect(sections.getByText('Needs you')).toBeVisible();
  // The hub's one live count: the open complaint and how long it has waited.
  await expect(sections.getByRole('link', { name: /Complaints/ })).toContainText(
    'Oldest waiting 5 h',
  );
  await noHorizontalOverflow(page);

  await sections.getByRole('link', { name: /Feature switches/ }).click();
  await expect(page).toHaveURL(/\/admin\/flags$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Feature switches' })).toBeVisible();
  await expect(page.getByText('No feature switches')).toBeVisible();
  await noHorizontalOverflow(page);

  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('navigation', { name: 'Admin sections' })).toBeVisible();
});
