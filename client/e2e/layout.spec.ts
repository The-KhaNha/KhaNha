import { expect, test, type Page } from '@playwright/test';
import budget from '../perf-budget.json' with { type: 'json' };
import type { OrderStatus, Role, User } from '../src/types/api';
import {
  config,
  menu,
  mockApi,
  noHorizontalOverflow,
  seedCart,
  signIn,
  store,
  summary,
  WEB_FONT,
} from './fixtures';

// Every route fits a 320px screen and 200% text with 44px controls, and loading or a late web font moves nothing.

test.beforeEach(async ({ page }) => mockApi(page));

/**
 * Anything past the right edge of the configured screen. Measured against the viewport Playwright set, not
 * `innerWidth`: mobile browsers widen the layout viewport to fit an overflowing page, which would hide the bug.
 */
async function overflowingPastScreen(page: Page): Promise<string[]> {
  const width = page.viewportSize()?.width ?? 0;
  return page.evaluate((screenWidth) => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || getComputedStyle(el).visibility === 'hidden') continue;
      // An icon is measured as a whole: its inner shapes may be drawn offset inside the svg's own box.
      if (el.parentElement?.closest('svg')) continue;
      // Content clipped by an ancestor that itself ends inside the screen is not visible past the edge: a row that
      // scrolls sideways on purpose (category chips, the popular rail) or a truncated label.
      let clippedInside = false;
      for (let p = el.parentElement; p && !clippedInside; p = p.parentElement) {
        clippedInside =
          getComputedStyle(p).overflowX !== 'visible' &&
          p.getBoundingClientRect().right <= screenWidth + 1;
      }
      if (box.right > screenWidth + 1 && !clippedInside) {
        out.push(
          `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 30)}" right=${Math.round(box.right)}`,
        );
      }
    }
    return out.slice(0, 5);
  }, width);
}

/**
 * Visible controls a finger must hit that are shorter than 44px, once entrances have played (a stepper scales in from
 * 90%, 39.6px). A control in a group of cards that skips rendering off screen is measured by its layout height: WebKit
 * keeps such a stepper at its last sampled frame (43.7px) until it scrolls into view, where it renders at 44px.
 */
async function smallTapTargets(page: Page): Promise<string[]> {
  await settle(page);
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea'))
      .filter((el) => el.getAttribute('aria-hidden') !== 'true' && el.tabIndex !== -1)
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => ({
        el,
        height: el.checkVisibility({ contentVisibilityAuto: true })
          ? el.getBoundingClientRect().height
          : el.offsetHeight,
      }))
      .filter(({ height }) => height < 44)
      .map(
        ({ el, height }) =>
          `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(height)}px`,
      ),
  );
}

/**
 * Controls whose label text runs past their own edges. Measures the text, not the box's scrollWidth: a badge pinned
 * to the corner (the cart count) overhangs on purpose, and text clipped on purpose (truncate) is not visible outside.
 */
async function labelsWiderThanControl(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('button, a[href]'))) {
      if (el.getClientRects().length === 0) continue;
      const box = el.getBoundingClientRect();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const label = node.textContent?.trim();
        let placedOrClipped = false;
        for (
          let p = node.parentElement;
          p && !placedOrClipped;
          p = p === el ? null : p.parentElement
        ) {
          const style = getComputedStyle(p);
          placedOrClipped =
            style.position === 'absolute' ||
            style.position === 'fixed' ||
            style.overflowX !== 'visible';
        }
        if (!label || placedOrClipped) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const text = range.getBoundingClientRect();
        // A label hidden on phones (the staff header's "Profile") has no box at all.
        if (text.width === 0) continue;
        if (text.left < box.left - 1 || text.right > box.right + 1) {
          out.push(
            `${el.tagName.toLowerCase()} "${label.slice(0, 30)}" ${Math.round(text.width)}px in ${Math.round(box.width)}px`,
          );
          break;
        }
      }
    }
    return out;
  });
}

/**
 * Text cut off by a box that hides its overflow, with no ellipsis to say so: a word the reader never sees. A row that
 * scrolls (overflow auto) keeps its text reachable, a truncated label ends in "…", and screen-reader-only text is
 * clipped on purpose.
 */
async function textCutOff(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const label = node.textContent?.trim();
      if (!label || !node.parentElement) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const text = range.getBoundingClientRect();
      if (text.width === 0) continue;
      for (let p: HTMLElement | null = node.parentElement; p; p = p.parentElement) {
        const style = getComputedStyle(p);
        if (style.overflowX === 'visible') continue;
        const box = p.getBoundingClientRect();
        const cut = text.left < box.left - 1 || text.right > box.right + 1;
        const meant =
          style.overflowX === 'auto' ||
          style.overflowX === 'scroll' ||
          style.textOverflow === 'ellipsis' ||
          box.width <= 1;
        if (cut && !meant)
          out.push(
            `"${label.slice(0, 30)}" ${Math.round(text.width)}px in ${Math.round(box.width)}px`,
          );
        break;
      }
    }
    return out.slice(0, 5);
  });
}

/** Controls shorter than what is in them: a fixed height at large text, so one row's words cover the next's. */
async function contentTallerThanControl(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('a[href], button'))
      .filter(
        (el) =>
          el.getClientRects().length > 0 &&
          getComputedStyle(el).overflowY === 'visible' &&
          el.scrollHeight > el.clientHeight + 1,
      )
      .map(
        (el) =>
          `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 30)}" ${el.scrollHeight} in ${el.clientHeight}`,
      ),
  );
}

/**
 * Content drawn past its card's edge: still inside the screen, so the edge check misses it (Profile's "Verified"
 * badge at 200% text sat over the card's border).
 */
async function pastItsCard(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('.rounded-card *'))) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || el.parentElement?.closest('svg')) continue;
      const card = el.parentElement?.closest<HTMLElement>('.rounded-card');
      if (!card) continue;
      // Clipped or scrolled inside the card: never drawn past it.
      let clipped = false;
      for (let p: HTMLElement | null = el.parentElement; p && !clipped; p = p.parentElement) {
        clipped = getComputedStyle(p).overflowX !== 'visible';
        if (p === card) break;
      }
      const edge = card.getBoundingClientRect();
      if (!clipped && (box.right > edge.right + 1 || box.left < edge.left - 1))
        out.push(
          `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(box.left)}-${Math.round(box.right)} in ${Math.round(edge.left)}-${Math.round(edge.right)}`,
        );
    }
    return out.slice(0, 5);
  });
}

/** Control labels squeezed so narrow that their words break letter by letter. */
async function squeezedControlLabels(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('a[href], button'))) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const label = node.textContent?.trim() ?? '';
        if (label.replace(/\s/g, '').length < 4 || !node.parentElement) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const { width } = range.getBoundingClientRect();
        // One line is not broken: "Save" alone is under 2.5em. No box or 1px: hidden, or screen-reader-only text.
        if (range.getClientRects().length < 2 || width <= 1) continue;
        if (width < parseFloat(getComputedStyle(node.parentElement).fontSize) * 2.5)
          out.push(
            `${el.tagName.toLowerCase()} "${label.slice(0, 30)}" ${Math.round(width)}px wide`,
          );
      }
    }
    return out;
  });
}

const manager: Partial<User> = {
  memberships: [
    { storeId: store.id, storeSlug: store.slug, storeName: store.name, role: 'MANAGER' },
  ],
};

// The team page's answer. mockApi has no route for it (a 404 shows only the error state), so a spec that measures the
// page mocks it: a member and an invite whose name and address are one long word, which is what overflows a row.
const teamAnswer = {
  members: [
    {
      id: 'm1',
      userId: 'u1',
      name: 'Anishka',
      email: 'a@example.com',
      role: 'MANAGER',
      joinedAt: '2026-11-01T00:00:00Z',
    },
    {
      id: 'm2',
      userId: 'u2',
      name: 'Venkataraghavan-Subramaniam',
      email: 'venkataraghavan.subramaniam@north-gate-library-annexe.example.edu',
      role: 'STAFF',
      joinedAt: '2026-11-02T00:00:00Z',
    },
  ],
  invites: [
    {
      id: 'v1',
      email: 'new.hire.with.a.very.long.address@north-gate-library-annexe.example.edu',
      role: 'STAFF',
      expiresAt: '2026-12-20T00:00:00Z',
      createdAt: '2026-12-13T00:00:00Z',
    },
  ],
};

// The console's gate: every admin route reads site settings before it draws its section.
const adminSettings = (page: Page) =>
  page.route('**/api/admin/settings', (route) =>
    route.fulfill({ json: { settings: { updatedAt: '2026-09-27T00:00:00Z' } } }),
  );

const LAYOUT_ROUTES: {
  path: string;
  role?: Role;
  status?: OrderStatus;
  /** Tells apart two cases of one path and role in the test title. */
  label?: string;
  account?: Partial<User>;
  /** Answers this route needs beyond mockApi's. */
  setup?: (page: Page) => Promise<unknown>;
  /** What must be on screen before the layout is measured, so a page still loading or in its error state cannot pass. */
  ready?: (page: Page) => Promise<unknown>;
}[] = [
  // The store list: two stores, so `/` stays the list (with one it redirects to the store).
  {
    path: '/',
    setup: (page) =>
      page.route('**/api/stores', (route) =>
        route.fulfill({
          json: {
            stores: [
              summary(store),
              summary({ ...store, id: 's2', slug: 'north-gate', name: 'Campus Cafe North Gate' }),
            ],
          },
        }),
      ),
  },
  // The store's page.
  { path: '/s/cafe' },
  { path: '/s/cafe/menu' },
  { path: '/cart' },
  { path: '/login' },
  { path: '/register' },
  // Its card title is one long line at 200% text (/break, 23 December 2026).
  { path: '/forgot-password' },
  // With every detail an admin can type in, the long ones unbroken.
  {
    path: '/policies',
    setup: (page) =>
      page.route('**/api/config', (route) =>
        route.fulfill({
          json: {
            ...config,
            legal: {
              ...config.legal,
              officerName: 'Asha Raghunathan Venkataraman',
              officerDesignation: 'Grievance officer and operations manager',
              officerEmail: 'grievance.officer.north-gate@campus-canteen-services.example.com',
              officerPhone: '+91 80 4567 8900',
              sellerName: 'Campus Canteen Services Private Limited',
              sellerAddress: '12 Library Road, North Gate, Bengaluru 560001',
              supportEmail: 'support@campus-canteen-services.example.com',
            },
          },
        }),
      ),
    ready: (page) => expect(page.getByText('Asha Raghunathan Venkataraman')).toBeVisible(),
  },
  // Static documents: the longest pages a customer reads, and the KYC reviewer's first stop.
  { path: '/legal/terms' },
  { path: '/legal/privacy' },
  { path: '/orders', role: 'CUSTOMER' },
  // Verify and Change side by side, which a verified account with no phone never shows (/break, 23 December 2026).
  // The admin console's hub: NavRow's grouped list, with a live count and the section hints.
  {
    path: '/admin',
    role: 'ADMIN',
    setup: async (page) => {
      await adminSettings(page);
      await page.route('**/api/admin/complaints?status=open', (route) =>
        route.fulfill({
          json: { complaints: [{ id: 'c1', status: 'OPEN', createdAt: '2026-09-27T00:00:00Z' }] },
        }),
      );
    },
    ready: (page) => expect(page.getByRole('link', { name: /Feature switches/ })).toBeVisible(),
  },
  // The Open | Answered pair above a complaint.
  {
    path: '/admin/complaints',
    role: 'ADMIN',
    setup: async (page) => {
      await adminSettings(page);
      await page.route('**/api/admin/complaints?status=open', (route) =>
        route.fulfill({
          json: {
            complaints: [
              {
                id: 'c1',
                kind: 'ORDER',
                status: 'ESCALATED',
                customerName: 'Asha',
                order: null,
                body: 'The order was cold.',
                photo: null,
                storeNote: null,
                resolutionNote: null,
                escalationReason: 'STORE_TIMEOUT',
                createdAt: '2026-09-27T00:00:00Z',
              },
            ],
          },
        }),
      );
    },
    ready: (page) => expect(page.getByText('The order was cold.')).toBeVisible(),
  },
  // The filter grid's two date fields and select, above one entry.
  {
    path: '/admin/audit',
    role: 'ADMIN',
    setup: async (page) => {
      await adminSettings(page);
      await page.route('**/api/admin/audit', (route) =>
        route.fulfill({
          json: {
            entries: [
              {
                id: 1,
                occurredAt: '2026-09-27T00:00:00Z',
                actorType: 'USER',
                actorId: 'a1',
                actorName: 'Asha',
                action: 'feature_flag.updated',
                entityType: 'feature_flag',
                entityId: 'online_payments',
                changes: { enabled: [false, true] },
              },
            ],
            nextCursor: null,
          },
        }),
      );
    },
    ready: (page) => expect(page.getByText('feature_flag.updated')).toBeVisible(),
  },
  {
    path: '/profile',
    role: 'CUSTOMER',
    account: { emailVerified: false, phone: '+919876543210', phoneVerified: false },
    // The controls this case is for, so a signed-out profile (same URL) cannot pass it unmeasured.
    ready: async (page) => {
      await expect(page.getByRole('button', { name: 'Verify email' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Verify phone number' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Change phone number' })).toBeVisible();
    },
  },
  // Verified badges beside a long address and their Change buttons.
  {
    path: '/profile',
    role: 'CUSTOMER',
    label: 'verified',
    account: {
      email: 'firstname.lastname.department@university-campus.example.edu',
      emailVerified: true,
      phone: '+919876543210',
      phoneVerified: true,
    },
    ready: (page) => expect(page.getByText('Verified').first()).toBeVisible(),
  },
  // "Your stores", with a name long enough to wrap beside its Leave button.
  {
    path: '/profile',
    role: 'STAFF',
    account: {
      memberships: [
        {
          storeId: store.id,
          storeSlug: store.slug,
          storeName: 'The Campus Cafe at the North Gate Library Annexe',
          role: 'STAFF',
        },
      ],
    },
  },
  // The order page's hero changes its whole layout with the status.
  ...(['PLACED', 'PREPARING', 'READY', 'COLLECTED', 'CANCELLED'] as const).map((status) => ({
    path: '/orders/o1',
    role: 'CUSTOMER' as const,
    status,
  })),
  // The board itself: with the fixtures' one membership, `/staff` redirects here.
  { path: '/staff/cafe', role: 'STAFF' },
  // An account on no store's team: the switcher's empty state.
  { path: '/staff', role: 'CUSTOMER' },
  // A manager's board carries the shell's Board | Manage tabs under the header.
  { path: '/staff/cafe', role: 'CUSTOMER', account: manager },
  // The stock screen of a manager: the staff switch, a row with a count and a low one.
  {
    path: '/staff/cafe/manage/stock',
    role: 'CUSTOMER',
    account: {
      memberships: [
        { storeId: store.id, storeSlug: store.slug, storeName: store.name, role: 'MANAGER' },
      ],
    },
  },
  // The hours editor of a manager, with a day that has hours (its Add and Copy row).
  { path: '/staff/cafe/manage/hours', role: 'CUSTOMER', account: manager },
  // The menu editor of a manager: each row's name, move buttons and switch, and the Choices heading's Add choice.
  { path: '/staff/cafe/manage/menu', role: 'CUSTOMER', account: manager },
  // The store profile (its Change photo button) and the team page of a manager: both ran past 360px at 200% text
  // (the 2026-12-04 audit, E1). The team is mocked with a member and an invite whose rows must be showing.
  { path: '/staff/cafe/manage/profile', role: 'CUSTOMER', account: manager },
  {
    path: '/staff/cafe/manage/team',
    role: 'CUSTOMER',
    account: manager,
    setup: (page) =>
      page.route('**/api/stores/s1/members', (route) => route.fulfill({ json: teamAnswer })),
    ready: async (page) => {
      await expect(page.getByText(teamAnswer.members[1]!.name)).toBeVisible();
      await expect(page.getByText(teamAnswer.invites[0]!.email)).toBeVisible();
    },
  },
  // The order page asking for WhatsApp updates: its "Open WhatsApp" ran past the card at 200% text (P7-B, 25 Dec).
  {
    path: '/orders/o1',
    role: 'CUSTOMER',
    label: 'WhatsApp ask',
    setup: (page) =>
      page.route('**/api/stores/s1', (route) =>
        route.fulfill({ json: { store: { ...store, whatsapp: { number: '919876543210' } } } }),
      ),
    ready: (page) => expect(page.getByRole('button', { name: 'Open WhatsApp' })).toBeVisible(),
  },
  // A menu with two banner slides: its dots were 32px wide (P7-B, 25 Dec).
  {
    path: '/s/cafe/menu',
    label: 'two banner slides',
    setup: (page) =>
      page.route('**/api/stores/cafe/menu', (route) =>
        route.fulfill({
          json: {
            ...menu,
            banner: ['a1', 'a2'].map((id) => ({
              id,
              kind: 'SPECIAL',
              title: 'Paneer roll, today only',
              body: 'Fresh at noon',
              imageUrl: null,
              menuItemId: null,
              orderWindowRunId: null,
            })),
          },
        }),
      ),
    ready: async (page) => {
      await expect(page.getByRole('button', { name: 'Slide 2 of 2' })).toBeVisible();
      // The 44px check below measures height only: a dot must be wide enough to hit, too.
      for (const dot of await page.getByRole('button', { name: /^Slide \d of 2$/ }).all())
        expect((await dot.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(44);
    },
  },
  // A manager's new pre-order form: its two pickup times sat on one row past 360px at 200% text (P7-B, 25 Dec).
  {
    path: '/staff/cafe/manage/pre-orders',
    role: 'CUSTOMER',
    account: manager,
    setup: (page) =>
      page.route('**/api/stores/s1/order-windows', (route) =>
        route.fulfill({ json: { orderWindows: [] } }),
      ),
    ready: (page) => page.getByRole('button', { name: 'New pre-order' }).click(),
  },
];

/**
 * Waits for the web font and one-shot animations: the fallback font sets text wider, and an entrance or a celebration
 * ring may pass the edge while it plays. Only animations still playing: after a resize, WebKit never resolves
 * `finished` for one that had already finished, and the wait hung until the test timed out.
 */
async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    // Two frames: a measurement right after a resize can read the old width (WebKit under load once reported the
    // root at 360px on a 320px screen while a lazy page swapped its loading state for content).
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.playState !== 'finished' && a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    );
  });
}

/** Everything fits the current screen: nothing past the edge, no sideways scroll, no label or word cut off. */
async function fitsScreen(page: Page, when: string): Promise<void> {
  await settle(page);
  // Polled: a real overflow stays and fails; a layout caught mid-swap (a lazy page's loading state) passes once it
  // settles, instead of failing one run in many under a loaded machine.
  await expect
    .poll(() => overflowingPastScreen(page), {
      message: `elements past the right edge ${when}`,
      timeout: 3000,
    })
    .toEqual([]);
  expect(await labelsWiderThanControl(page), `labels past their button ${when}`).toEqual([]);
  expect(await textCutOff(page), `text cut off ${when}`).toEqual([]);
  expect(await contentTallerThanControl(page), `controls shorter than content ${when}`).toEqual([]);
  expect(await squeezedControlLabels(page), `control labels squeezed ${when}`).toEqual([]);
  expect(await pastItsCard(page), `content past its card ${when}`).toEqual([]);
  // An ellipsis is meant, but not on a label squeezed to nothing: at 200% text every store name once measured 0px.
  expect(
    await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('body *'))
        .filter((el) => {
          const style = getComputedStyle(el);
          if (style.textOverflow !== 'ellipsis' || !el.textContent?.trim()) return false;
          if (el.getClientRects().length === 0) return false;
          return el.getBoundingClientRect().width < parseFloat(style.fontSize) * 1.5;
        })
        .map(
          (el) =>
            `"${el.textContent?.trim().slice(0, 30)}" ${Math.round(el.getBoundingClientRect().width)}px`,
        )
        .slice(0, 5),
    ),
    `labels squeezed to under 3 characters ${when}`,
  ).toEqual([]);
  // A page title says where you are: it wraps rather than ending in "…" ("Orde…" told nobody anything).
  expect(
    await page.evaluate(() =>
      Array.from(document.querySelectorAll('h1'))
        .filter(
          (h) => getComputedStyle(h).textOverflow === 'ellipsis' && h.scrollWidth > h.clientWidth,
        )
        .map((h) => h.textContent ?? ''),
    ),
    `page titles cut short ${when}`,
  ).toEqual([]);
  // Text spilling out of its own box (a word wider than a narrow tile) is not an element past the edge, but it
  // still scrolls the page sideways.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
    `page width ${when}`,
  ).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
}

for (const { path, role, status, account, label, setup, ready } of LAYOUT_ROUTES) {
  test(`${path}${role ? ` (${role}${status ? `, ${status}` : ''})` : ''}${label ? ` (${label})` : ''}: every control is at least 44px, and it reflows at 320px and at 200% text`, async ({
    page,
  }) => {
    if (role) await signIn(page, role, status, account);
    await seedCart(page);
    await setup?.(page);
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.locator('main, #root > *').first()).toBeVisible();
    await ready?.(page);
    await page.waitForLoadState('networkidle');

    expect(await smallTapTargets(page), 'controls under 44px').toEqual([]);
    // One main landmark, so a screen reader can jump to the content; the full-screen pages render their own.
    await expect(page.locator('main')).toHaveCount(1);

    // WCAG 1.4.10 reflow: 320 CSS px wide (a 1280px screen at 400% zoom, or the narrowest phones).
    await page.setViewportSize({ width: 320, height: 640 });
    await fitsScreen(page, 'at 320px');

    // What a phone's largest text setting does: Tailwind sizes are rem, so everything scales from the root.
    await page.setViewportSize({ width: 360, height: 640 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    await fitsScreen(page, 'at 200% text');
  });
}

// Tablets: most staff work on a tablet or a laptop at the counter, and a customer may order from one. Every route again,
// upright and on its side, then upright at 200% text (a tablet's largest text setting).
const TABLETS = [
  { name: 'a tablet upright', width: 768, height: 1024 },
  { name: 'a tablet on its side', width: 1024, height: 768 },
] as const;

for (const { path, role, status, account, label, setup, ready } of LAYOUT_ROUTES) {
  test(`${path}${role ? ` (${role}${status ? `, ${status}` : ''})` : ''}${label ? ` (${label})` : ''} on a tablet: 44px controls, upright and on its side, and at 200% text`, async ({
    page,
  }) => {
    if (role) await signIn(page, role, status, account);
    await seedCart(page);
    await setup?.(page);
    await page.setViewportSize(TABLETS[0]);
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.locator('main, #root > *').first()).toBeVisible();
    await ready?.(page);
    await page.waitForLoadState('networkidle');

    for (const { name, width, height } of TABLETS) {
      await page.setViewportSize({ width, height });
      await fitsScreen(page, `on ${name}`);
      expect(await smallTapTargets(page), `controls under 44px on ${name}`).toEqual([]);
    }
    await page.setViewportSize(TABLETS[0]);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    await fitsScreen(page, `on ${TABLETS[0].name} at 200% text`);
  });
}

// A slow phone often never gets the web font: the fallback sets text wider, and at 200% text the board's tabs, Pause
// orders and the hours editor's Add time slot ran past 360px only then (the 2026-12-04 audit, E1). The loop above
// measures with the web font; these measure without it.
for (const path of [
  '/staff/cafe',
  '/staff/cafe/manage/profile',
  '/staff/cafe/manage/hours',
  '/staff/cafe/manage/menu',
  '/staff/cafe/manage/stock',
]) {
  test(`${path} (manager) without the web font: it fits 360px at 200% text`, async ({ page }) => {
    await signIn(page, 'CUSTOMER', undefined, manager);
    await page.route(WEB_FONT, (route) => route.abort());
    await page.goto(path);
    await expect(page.locator('main, #root > *').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.setViewportSize({ width: 360, height: 640 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    await fitsScreen(page, 'at 200% text without the web font');
  });
}

// "Manage" broke mid-word ("Mana / ge") at 200% text, squeezed between Back and the right slot (2026-12-04, E1b).
test('the manage header keeps its one-word title on one line at 200% text', async ({ page }) => {
  await signIn(page, 'CUSTOMER', undefined, manager);
  await page.goto('/staff/cafe/manage/menu');
  const title = page.locator('header h1').first();
  await expect(title).toBeVisible();
  await page.setViewportSize({ width: 360, height: 640 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  const lines = await title.evaluate((el) => {
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
    return Math.round(el.getBoundingClientRect().height / lineHeight);
  });
  expect(lines, 'lines the header title takes').toBe(1);
});

// The top bar drops its right slot below the title only when a word of the title cannot fit beside it. "Menu" fits at
// 200% text on 360px; a floor wider than the word dropped the cart button anyway, and the taller bar (201px) covered
// the category bar that sticks at a fixed top-14 (3.5rem, 112px at 200%).
test('the menu header stays one row at 200% text, clear of the category bar', async ({ page }) => {
  await page.goto('/s/cafe/menu');
  await expect(page.getByRole('heading', { name: store.name })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 640 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await page.evaluate(() => document.fonts.ready);
  const overlap = await page.evaluate(() => {
    const bar = document.querySelector('[aria-label="Menu categories"]')?.closest('.sticky');
    const header = document.querySelector('header');
    if (!bar || !header) return null;
    return header.getBoundingClientRect().bottom - parseFloat(getComputedStyle(bar).top);
  });
  expect(overlap, 'px of the category bar under the top bar').not.toBeNull();
  expect(overlap ?? 0, 'px of the category bar under the top bar').toBeLessThanOrEqual(1);
});

// "Order Again" (a finished order's card) ran 21px past a 360px screen at 200% text without the web font (2026-12-08).
test('/orders with a finished order without the web font: it fits 360px at 200% text', async ({
  page,
}) => {
  await signIn(page, 'CUSTOMER', 'COLLECTED');
  await page.route(WEB_FONT, (route) => route.abort());
  await page.goto('/orders');
  await expect(page.getByRole('button', { name: 'Order Again' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.setViewportSize({ width: 360, height: 640 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await fitsScreen(page, 'at 200% text without the web font');
});

// A title word wider than the whole row (a longer translation, or text past 200%) once pushed the page sideways: the
// title slot's floor was the longest word (code review, 2026-12-09). Alone on its row, the word now breaks instead.
test('a title word wider than the row breaks rather than widening the page (320px, 250% text)', async ({
  page,
}) => {
  await signIn(page, 'CUSTOMER');
  await page.route(WEB_FONT, (route) => route.abort());
  await page.goto('/notifications');
  await expect(page.locator('header h1').first()).toBeVisible();
  // Measured on this page, not a sign-in it was sent to (/break, 23 December 2026).
  await expect(page).toHaveURL(/\/notifications$/);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '250%';
  });
  const edge = await page
    .locator('header h1')
    .first()
    .evaluate((el) => Math.round(el.getBoundingClientRect().right));
  expect(edge, 'right edge of the title').toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

// A phone on its side with its largest text: the sticky top bar, the category chips, the cart bar and the bottom nav
// once covered all 360px of height at 640×360 and 200% text, leaving no item that could be tapped at any scroll.
for (const { name, width, height } of [
  { name: 'a phone on its side', width: 640, height: 360 },
  { name: 'a narrow landscape window', width: 500, height: 300 },
  // Upright with a cart: a cart bar that wrapped to four lines once left a 3px strip of menu to tap.
  { name: 'a phone upright', width: 360, height: 640 },
]) {
  test(`/s/cafe/menu on ${name} at 200% text: an item can still be added`, async ({ page }) => {
    await seedCart(page);
    await page.setViewportSize({ width, height });
    await page.goto('/s/cafe/menu');
    await expect(page.getByRole('heading', { name: store.name })).toBeVisible();
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    // A hit test needs only the layout: wait for the fonts, not for the entrance animations settle() waits out (that
    // wait timed out under a loaded parallel run).
    await page.evaluate(() => document.fonts.ready);

    // Polled: the cards may still be rendering or entering on a loaded runner. Each button is scrolled to the middle of
    // the screen and counts only if a tap at its centre lands on it rather than on a bar.
    const reachable = () =>
      page.getByRole('button', { name: /^Add .+ to cart$/ }).evaluateAll(
        (buttons) =>
          buttons.filter((el) => {
            el.scrollIntoView({ block: 'center' });
            const box = el.getBoundingClientRect();
            const top = document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2,
            );
            return top !== null && el.contains(top);
          }).length,
      );
    await expect
      .poll(reachable, { message: 'Add to cart buttons not covered by the bars' })
      .toBeGreaterThan(0);
  });
}

// An on-screen keyboard shrinks the layout viewport of an upright phone to about 360×480 in browsers that resize it
// (Firefox Android, Chrome before 108, in-app WebViews): `short:` once fired there too, so focusing a checkout field
// flipped the bottom nav to its compact row and back on blur. It is for a phone on its side only.
test('an upright phone with its keyboard open keeps the stacked bottom nav', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 480 });
  await page.goto('/');
  const tab = page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Home' });
  await expect(tab).toBeVisible();
  await expect(tab).toHaveCSS('flex-direction', 'column');
  // The keyboard can leave the layout viewport shorter than it is wide: still an upright phone (CSS calls that landscape).
  await page.setViewportSize({ width: 360, height: 300 });
  await expect(tab).toHaveCSS('flex-direction', 'column');
  // The widest upright phones (about 440px) with the keyboard open: the lower edge of the `short:` min-width.
  await page.setViewportSize({ width: 440, height: 300 });
  await expect(tab).toHaveCSS('flex-direction', 'column');
});

// Text scaled below 100% shrinks rem: the compact row must still be a 44px tap target (CLAUDE.md §2b).
test('a phone on its side with small text keeps 44px bottom nav tabs', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto('/');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '81.25%';
  });
  const tab = page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Home' });
  await expect(tab).toHaveCSS('flex-direction', 'row');
  expect((await tab.boundingBox())?.height).toBeGreaterThanOrEqual(44);
});

// A slow network delivers the web font after the content has painted in the fallback. The fallback faces in index.css
// are metric-matched, so the swap must not move anything (the CLS budget in perf-budget.json, CLAUDE.md §2b). Chromium only: WebKit has no
// layout-shift entries.
for (const { path, role } of [
  { path: '/s/cafe' },
  { path: '/s/cafe/menu' },
  { path: '/orders/o1', role: 'CUSTOMER' as const },
  { path: '/staff/cafe', role: 'STAFF' as const },
]) {
  test(`${path}: a late web font does not shift the layout`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'layout-shift entries are Chromium-only');
    if (role) await signIn(page, role);
    // Held until the text has been checked, not for a fixed time: on a slow CI runner the page can take as long to
    // render as any timeout, and the font would land first.
    let releaseFont = () => {};
    const fontHeld = new Promise<void>((resolve) => (releaseFont = resolve));
    await page.route(WEB_FONT, async (route) => {
      await fontHeld;
      await route.continue();
    });
    await page.addInitScript(() => {
      const w = window as unknown as { __cls: number };
      w.__cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as unknown as {
          value: number;
          hadRecentInput: boolean;
        }[]) {
          if (!entry.hadRecentInput) w.__cls += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    // `load` waits for the held font; the app has rendered long before it.
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    // Before the web font lands, the text must be drawn in a metric-matched fallback: an unlayered rule (the boot
    // style) overriding --font-sans, or a stack without the fallback faces, would draw it in whatever sans is left.
    // They need Roboto, Arial or Liberation Sans on the machine: CI has Liberation Sans (Playwright's --with-deps); a
    // laptop with none of them skips instead of failing, and CI never skips.
    const heading = page.locator(':is(h1, h2, h3, p):visible').first();
    await expect(heading).toBeVisible();
    await heading.evaluate((el) => el.setAttribute('data-font-probe', ''));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '[data-font-probe]',
    });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    const drawnIn = fonts.map((f) => f.familyName);
    const matched = drawnIn.some((name) => /^(Roboto|Arial|Liberation Sans|Arimo)$/.test(name));
    const installed = await page.evaluate(async () => {
      const faces = [...document.fonts].filter((f) => f.family.includes('Jakarta Fallback'));
      await Promise.all(faces.map((f) => f.load().catch(() => undefined)));
      return faces.some((f) => f.status === 'loaded');
    });
    test.skip(!process.env.CI && !installed, 'no Roboto, Arial or Liberation Sans installed');
    expect(matched, `heading drawn in ${drawnIn.join(', ')} before the web font arrives`).toBe(
      true,
    );
    releaseFont();
    await page.waitForFunction(() => document.fonts.check('700 16px "Plus Jakarta Sans"'), null, {
      timeout: 15_000,
    });
    await page.evaluate(() => document.fonts.ready);
    // Two frames for the swap to lay out and report.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
    expect(cls, 'layout shift when the web font arrives').toBeLessThanOrEqual(budget.cls);
  });
}

// The largest paint must not sit inside an entrance fade (docs/FRONTEND_STRUCTURE.md "The largest paint"): Chrome
// skips a paint at opacity 0 and does not count the fade, so the hero is only recorded at its next repaint (the web
// font swap, or never when fonts fail) and LCP reads seconds late. With the fonts blocked there is no later repaint.
for (const status of ['PLACED', 'READY', 'COLLECTED'] as const) {
  test(`the order page's largest paint is its hero, counted when it first shows (${status})`, async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'largest-contentful-paint entries are Chromium-only');
    await signIn(page, 'CUSTOMER', status);
    await page.route(WEB_FONT, (route) => route.abort());
    await page.goto('/orders/o1');
    await expect(page.locator('main section').first()).toBeVisible();
    // The header's title is the first candidate and the hero's paint is reported a few frames later (~100 ms), so
    // poll the newest candidate. A hero inside a fade is never reported here (nothing repaints it), and the poll fails.
    const largest = () =>
      page.evaluate(
        () =>
          new Promise<string>((resolve) => {
            setTimeout(() => resolve('none'), 500);
            new PerformanceObserver((list, observer) => {
              observer.disconnect();
              const entries = list.getEntries() as unknown as { element: Element | null }[];
              const last = entries.at(-1)?.element ?? null;
              const hero = document.querySelector('main section');
              resolve(last && hero?.contains(last) ? 'hero' : (last?.tagName ?? 'none'));
            }).observe({ type: 'largest-contentful-paint', buffered: true });
          }),
      );
    await expect
      .poll(largest, { message: 'the largest paint is in the hero', timeout: 1_500 })
      .toBe('hero');
  });
}

// Loading a page must move nothing: a top margin on the lazy fallback collapsed through <body> on the full-screen
// routes (everything jumped 16px down and back), and the staff header wrapped when "Connecting…" became "Updated just
// now" (the board jumped 36px). The staff board's first poll is held back so its loading state paints first.
// Held to 0.01: the web font's own swap moves a line by a pixel (about 0.001); a real jump is 0.025 and up.
for (const { path, role, width, banner } of [
  { path: '/login', width: 360 },
  // The banner draws once the menu answers, at the height its slides share: nothing under it moves (P7-B.4).
  { path: '/s/cafe/menu', width: 360, banner: true },
  { path: '/register', width: 360 },
  // Whether the header's clock cluster fits beside the wordmark depends on the width: check the phone range.
  ...[360, 390, 412].map((width) => ({ path: '/staff/cafe', role: 'STAFF' as const, width })),
] as { path: string; role?: Role; width: number; banner?: boolean }[]) {
  test(`${path} at ${width}px: loading the page moves nothing`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'layout-shift entries are Chromium-only');
    await page.setViewportSize({ width, height: 640 });
    if (banner)
      await page.route('**/api/stores/cafe/menu', (route) =>
        route.fulfill({
          json: {
            ...menu,
            banner: [
              {
                id: 'a1',
                kind: 'SPECIAL',
                title: 'Paneer roll, today only',
                body: 'Fresh at noon',
                imageUrl: null,
                menuItemId: null,
                orderWindowRunId: null,
              },
            ],
          },
        }),
      );
    if (role) {
      await signIn(page, role);
      await page.route(/\/api\/(stores\/s1\/)?orders/, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 800));
        await route.fallback();
      });
    }
    await page.addInitScript(() => {
      const w = window as unknown as { __shifts: string[]; __cls: number };
      w.__shifts = [];
      w.__cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as unknown as {
          value: number;
          sources: { node?: Node }[];
        }[]) {
          const nodes = entry.sources.map((s) => (s.node as Element | undefined)?.tagName ?? '?');
          w.__shifts.push(`${entry.value.toFixed(4)} ${nodes.join(',')}`);
          w.__cls += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    // Two frames after the network is quiet: a shift entry is queued with the frame that moved something.
    await page.evaluate(
      () => new Promise((frame) => requestAnimationFrame(() => requestAnimationFrame(frame))),
    );
    const { cls, shifts } = await page.evaluate(() => {
      const w = window as unknown as { __shifts: string[]; __cls: number };
      return { cls: w.__cls, shifts: w.__shifts };
    });
    expect(cls, `layout shift while the page loaded: ${shifts.join(' | ')}`).toBeLessThanOrEqual(
      0.01,
    );
  });
}

// P6.4: the board in lanes from tablet width; a phone keeps the one list with its filter chips.
for (const { width, lanes } of [
  { width: 360, lanes: false },
  { width: 768, lanes: true },
  { width: 1280, lanes: true },
]) {
  test(`the staff board at ${width}px ${lanes ? 'shows a lane per stage' : 'keeps one list'} with no overflow`, async ({
    page,
  }) => {
    await mockApi(page);
    await signIn(page, 'STAFF');
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/staff/cafe');
    await expect(page.getByRole('article')).toHaveCount(1);
    await expect(page.getByRole('region', { name: 'New' })).toHaveCount(lanes ? 1 : 0);
    await expect(page.getByRole('searchbox', { name: 'Search orders' })).toBeVisible();
    await noHorizontalOverflow(page);
  });
}

// The staff board's tiles: about four to the space of the old ticket, across the whole screen.
/** A board of `count` new orders, each with `lines` lines; call after signIn, whose order mock this replaces. */
async function tiledBoard(page: Page, count: number, lines = 1, status = 'PLACED'): Promise<void> {
  const now = new Date().toISOString();
  const orders = Array.from({ length: count }, (_, n) => ({
    id: `o${n}`,
    orderNumber: 100 + n,
    status,
    paymentStatus: 'PAID',
    total: 120 * lines,
    customerName: 'Anishka Ramachandran',
    hasPhone: false,
    note: 'Less sugar, please',
    estimatedReadyAt: now,
    holdExpiresAt: null,
    preorder: null,
    acceptanceDeadline: null,
    promisedReadyAt: null,
    slaBreachedAt: now,
    readyAt: null,
    pickupDeadline: null,
    statusReason: null,
    payment: null,
    refunds: [],
    pickup: { token: `A-0${10 + n}`, code: null, qrPayload: null },
    createdAt: now,
    updatedAt: now,
    store: { id: store.id, name: store.name, slug: store.slug },
    items: Array.from({ length: lines }, (_, l) => ({
      id: `l${l}`,
      menuItemId: 'i1',
      name: 'Hazelnut Cold Coffee',
      unitPrice: 120,
      quantity: 2,
      lineTotal: 240,
      note: 'No ice',
    })),
  }));
  await page.route('**/api/stores/s1/orders', (route) => route.fulfill({ json: { orders } }));
  await page.route('**/api/stores/s1/orders/o0', (route) =>
    route.fulfill({ json: { order: { ...orders[0], timeline: [] } } }),
  );
}

/** How many tiles share the first tile's row (the first lane's, from tablet width). */
const tilesPerRow = (page: Page) =>
  page.getByRole('article').evaluateAll((tiles) => {
    const first = tiles[0]?.getBoundingClientRect();
    return tiles.filter((tile) => Math.abs(tile.getBoundingClientRect().top - first!.top) < 2)
      .length;
  });

test('the staff board shows two tiles side by side on a phone and two per lane at 1024px', async ({
  page,
}) => {
  await signIn(page, 'STAFF');
  await tiledBoard(page, 4);
  for (const width of [360, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/staff/cafe');
    await expect(page.getByRole('article')).toHaveCount(4);
    expect(await tilesPerRow(page), `tiles per row at ${width}px`).toBe(2);
    await noHorizontalOverflow(page);
  }
});

test('the staff board fills a laptop screen: no empty sides, more tiles per row than at 1024px', async ({
  page,
}) => {
  await signIn(page, 'STAFF');
  await tiledBoard(page, 8);
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto('/staff/cafe');
  await expect(page.getByRole('article')).toHaveCount(8);
  const narrow = await tilesPerRow(page);
  for (const width of [1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    // The board and the header's rows: nothing but the 32px gutter on each side.
    for (const box of [page.getByRole('main'), page.getByRole('banner').locator('> div').first()]) {
      const content = await box.evaluate((el) => {
        const style = getComputedStyle(el);
        return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      });
      expect(content, `content width at ${width}px`).toBeGreaterThanOrEqual(width - 2 * 32 - 20);
    }
    expect(await tilesPerRow(page), `tiles per row at ${width}px`).toBeGreaterThan(narrow);
  }
});

test('an eight-line order on the board at 320px and at 200% text: one column, nothing past the edge', async ({
  page,
}) => {
  await signIn(page, 'STAFF');
  await tiledBoard(page, 2, 8);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/staff/cafe');
  await expect(page.getByRole('article')).toHaveCount(2);
  const check = async (when: string) => {
    expect(await tilesPerRow(page), `one column ${when}`).toBe(1);
    await fitsScreen(page, when);
    expect(await smallTapTargets(page), `controls under 44px ${when}`).toEqual([]);
  };
  await check('at 320px');
  await page.setViewportSize({ width: 360, height: 640 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await check('at 200% text');
});

// An order to accept makes a fourth lane: at 768px and 200% text four equal columns spilled out of their tiles, and in
// the opened order the status pill and Close squeezed the token to one letter per line.
test('the staff board and an opened order at 200% text on a tablet and a phone', async ({
  page,
}) => {
  await signIn(page, 'STAFF');
  await tiledBoard(page, 2, 2, 'AWAITING_ACCEPTANCE');
  for (const [width, height] of [
    [768, 1024],
    [360, 640],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/staff/cafe');
    await expect(page.getByRole('article')).toHaveCount(2);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    await fitsScreen(page, `at ${width}px and 200% text`);
    // A tile clips what spills out of it, so a button cut off at its edge shows only as the tile's own overflow.
    const spilled = await page
      .getByRole('article')
      .evaluateAll((tiles) => tiles.filter((t) => t.scrollWidth > t.clientWidth + 1).length);
    expect(spilled, `tiles with clipped content at ${width}px`).toBe(0);
    // Dispatched: the tall sticky header can cover the middle of a tile at this size.
    await page.getByRole('button', { name: 'Open order A-010' }).dispatchEvent('click');
    const token = page.getByRole('dialog').getByRole('heading', { name: 'A-010' });
    const lines = await token.evaluate(
      (el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
    );
    expect(lines, `lines of the token at ${width}px`).toBeLessThan(1.5);
    expect(await sidewaysScroll(page), `the opened order scrolls sideways at ${width}px`).toBe(0);
  }
  // The step forward's full label ("Start Preparing") is the widest button in the opened order's foot.
  await tiledBoard(page, 1, 2, 'PLACED');
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/staff/cafe');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await page.getByRole('button', { name: 'Open order A-010' }).dispatchEvent('click');
  await expect(
    page.getByRole('dialog').getByRole('button', { name: 'Start Preparing' }),
  ).toBeVisible();
  expect(await sidewaysScroll(page), 'the opened order scrolls sideways at 360px').toBe(0);
});

/** How far the open dialog's content runs past its own width (a label pushing a button out of it). */
function sidewaysScroll(page: Page): Promise<number> {
  return page
    .getByRole('dialog')
    .evaluate((el) => Math.max(0, el.scrollWidth - el.clientWidth - 1));
}

test('a long order opened on a phone keeps its actions on screen', async ({ page }) => {
  await signIn(page, 'STAFF');
  await tiledBoard(page, 1, 20);
  await page.setViewportSize({ width: 390, height: 740 });
  await page.goto('/staff/cafe');
  await page.getByRole('button', { name: 'Open order A-010' }).click();
  const sheet = page.getByRole('dialog');
  for (const name of ['Start Preparing', 'Cancel order'])
    await expect(sheet.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
});

// P6.4: at 360×640 and 200% text the staff header alone (clock, Pause, view toggle, chips) once stood 734px tall and
// sticky, so no ticket could ever be scrolled out from under it and tapped.
test('the staff board on a phone at 200% text: a ticket can still be opened', async ({ page }) => {
  await mockApi(page);
  await signIn(page, 'STAFF');
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/staff/cafe');
  await expect(page.getByRole('article')).toHaveCount(1);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await page.evaluate(() => document.fonts.ready);
  const reachable = () =>
    page.getByRole('button', { name: /^Open order / }).evaluateAll(
      (buttons) =>
        buttons.filter((el) => {
          el.scrollIntoView({ block: 'center' });
          const box = el.getBoundingClientRect();
          const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return top !== null && el.contains(top);
        }).length,
    );
  await expect.poll(reachable).toBeGreaterThan(0);
});

// A store page's View Menu is in reach on a 360×640 phone without scrolling: under the full pitch it sat under the
// bottom nav. The hit test at its bottom edge fails while the nav (or anything else) covers it, or it is below the fold.
test("a store page's View Menu is on the first screen of a 640px phone", async ({ page }) => {
  await page.goto(`/s/${store.slug}`);
  const viewMenu = page.getByRole('link', { name: /^View Menu/ });
  await expect(viewMenu).toBeVisible();
  // Polled: the page's entrance (fade-up) moves it for a moment.
  await expect
    .poll(() =>
      viewMenu.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.bottom - 2);
        return hit !== null && el.contains(hit);
      }),
    )
    .toBe(true);
});

// The sheet stood 894px tall in a 640px viewport at 200% text and did not scroll: its title and input were cut off.
// An admin's sheet saves the number as is (a customer's goes on to a WhatsApp code, which needs Supabase Auth).
test('the phone number sheet at 200% text: all of it can be reached, and it saves', async ({
  page,
}) => {
  await signIn(page, 'ADMIN');
  let saves = 0;
  await page.route('**/api/me', (route) =>
    ++saves === 1 ? route.abort() : route.fulfill({ json: { user: { phone: '9876543210' } } }),
  );
  await page.goto('/profile');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await page.getByRole('button', { name: 'Add a phone number' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add a phone number' });
  // Saved empty first: the error line makes the sheet as tall as it gets.
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByText('Please enter your phone number.')).toBeVisible();
  await expect.poll(async () => (await sheet.boundingBox())?.y ?? -1).toBeGreaterThanOrEqual(0);
  await sheet.getByLabel('Phone', { exact: true }).fill('98765 43210');
  await sheet.getByRole('button', { name: 'Save' }).click();
  // The save that never reached the server: its message fits the sheet, above a Save that still works.
  const failure = sheet.getByRole('alert');
  await failure.scrollIntoViewIfNeeded();
  await expect(failure).toBeInViewport({ ratio: 1 });
  expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText('9876543210')).toBeVisible();
});
