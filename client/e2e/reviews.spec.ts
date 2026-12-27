import { expect, test } from '@playwright/test';
import { mockApi, noHorizontalOverflow, signIn, store, watchConsole } from './fixtures';

// P7.5 on mocked answers, behind the `reviews` flag: a collected order is rated in three taps, and the café's page
// shows its stars and its reviews.
const soon = () => new Date(Date.now() + 3_600_000).toISOString();

test('a collected order is rated in three taps', async ({ page }) => {
  const problems = watchConsole(page);
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'COLLECTED');
  await page.goto('/orders/o1');
  const order = await page.evaluate(async () => {
    const answer = await fetch('/api/orders/o1');
    return ((await answer.json()) as { order: object }).order;
  });
  // The fixture order carries no `review`: the server sends one to the order's owner while the flag is on. Registered
  // after signIn, so it answers the order page's read.
  let review: object = { id: null, until: soon() };
  await page.route(/\/api\/orders\/o1$/, (route) =>
    route.fulfill({ json: { order: { ...order, review } } }),
  );
  await page.route('**/api/me/complaints', (route) => route.fulfill({ json: { complaints: [] } }));
  const posts: unknown[] = [];
  await page.route('**/api/orders/o1/review', (route) => {
    posts.push(route.request().postDataJSON());
    review = { id: 'r1', rating: 5, comment: null, tags: [], items: [], editableUntil: soon() };
    return route.fulfill({
      status: 201,
      json: { review: { id: 'r1', rating: 5, editableUntil: soon(), status: 'PUBLISHED' } },
    });
  });

  await page.reload();
  await page.getByRole('button', { name: 'Rate your order' }).click();
  await page.getByRole('radio', { name: '5 stars' }).click();
  await noHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Send rating' }).click();

  await expect(page.getByRole('img', { name: '5 out of 5 stars' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change rating' })).toBeVisible();
  expect(posts).toEqual([{ rating: 5, tags: [], items: [] }]);
  expect(problems).toEqual([]);
});

test('the café page shows its stars and reviews', async ({ page }) => {
  const problems = watchConsole(page);
  await mockApi(page);
  await page.route('**/api/stores/cafe', (route) =>
    route.fulfill({ json: { store: { ...store, rating: { value: 4.3, count: 120 } } } }),
  );
  await page.route('**/api/stores/cafe/reviews', (route) =>
    route.fulfill({
      json: {
        reviews: [
          {
            id: 'r1',
            rating: 4,
            comment: 'x'.repeat(200),
            tags: ['great_taste'],
            items: [{ menuItemId: 'i1', name: 'Cold Coffee', liked: true }],
            createdAt: '2026-12-20T10:00:00Z',
            author: 'Asha S.',
          },
        ],
        nextCursor: null,
      },
    }),
  );
  await page.goto('/s/cafe');
  await expect(page.getByText('(120)')).toBeVisible();
  await expect(page.getByText('Asha S.')).toBeVisible();
  await noHorizontalOverflow(page);
  expect(problems).toEqual([]);
});
