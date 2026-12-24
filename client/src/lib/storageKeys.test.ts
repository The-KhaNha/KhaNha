import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({
  getSupabase: () => Promise.reject(new Error('not in this test')),
  mayHaveSession: () => false,
}));
// Signing out talks to Supabase; here only what the auth store does locally matters.
vi.mock('../services/auth', () => ({
  signOut: () => Promise.resolve(),
  signIn: vi.fn(),
  fetchMe: vi.fn(),
  register: vi.fn(),
}));

/**
 * Every key this app writes to browser storage, and why it is safe. A new key fails the first test until it is
 * classified here: a key holding what someone typed or their own data must be cleared when a session ends, in
 * features/auth/authStore.ts (always loaded), and the second test proves it (a checkout draft once leaked to the
 * next account because only the lazy checkout chunk cleared it).
 */
const STORAGE_KEYS: Record<
  string,
  { scope: 'public' | 'device' | 'session' | 'user-typed' | 'user-data'; why: string }
> = {
  khanha_auth: {
    scope: 'session',
    why: 'the signed-in user and token mirror; logout itself empties it',
  },
  khanha_last_active: {
    scope: 'session',
    why: 'the idle sign-out clock; clearActivity() on every sign-out',
  },
  khanha_auto_reload: {
    scope: 'device',
    why: 'sessionStorage: when the app last reloaded itself after a failed download (a time, no personal data)',
  },
  khanha_cache: {
    scope: 'public',
    why: 'useResource({ persist }) for public reads only (menu, store, config)',
  },
  khanha_cart: {
    scope: 'device',
    why: "items and quantities, a shared phone's cart by design; its typed line notes are cleared on sign-in and sign-out",
  },
  khanha_checkout: {
    scope: 'user-typed',
    why: 'sessionStorage: checkout name, phone and note; cleared on sign-in and sign-out',
  },
  khanha_checkout_key: {
    scope: 'user-data',
    why: "the checkout attempt's idempotency key, its cart lines and its order id (ids only, localStorage so a second tab finds the same checkout); cleared on sign-in and sign-out",
  },
  khanha_push_dismissed: {
    scope: 'device',
    why: 'a flag: this device said "not now" to the notification ask; no personal data',
  },
  khanha_banner_dismissed: {
    scope: 'device',
    why: 'the ids of banner slides this device hid; no personal data',
  },
  khanha_push_subscription: {
    scope: 'device',
    why: "the opaque id of this device's push subscription, kept to delete it when push is turned off",
  },
  khanha_board_sound: {
    scope: 'device',
    why: 'a flag: the staff board sound switch is on for this device; no personal data, kept through sign-out',
  },
  khanha_lang: {
    scope: 'device',
    why: 'the staff language choice (en or hi) for this device; no personal data, kept through sign-out',
  },
  khanha_store_features: {
    scope: 'user-data',
    why: "the last good per-caller café feature flags (localStorage), the staff board's fallback; cleared on sign-in and sign-out",
  },
  khanha_section: {
    scope: 'device',
    why: 'sessionStorage: the last section (customer, staff, admin) this tab showed, so a shared page keeps its chrome; cleared on sign-in and sign-out',
  },
  khanha_last_store: {
    scope: 'device',
    why: 'sessionStorage: the slug of the store this tab last opened in the staff shell, for the Orders tab; still cleared on sign-in and sign-out (forgetShellMemory)',
  },
  khanha_register: {
    scope: 'user-typed',
    why: 'sign-up name, email, phone; cleared on sign-in and sign-out',
  },
  khanha_forgot: {
    scope: 'user-typed',
    why: 'sessionStorage: the address a reset code went to (never the code or a password), so a reload keeps the code step; cleared on starting again, sign-in and sign-out',
  },
  khanha_oauth_next: {
    scope: 'device',
    why: 'sessionStorage: the in-app path a Google sign-in returns to (no personal data); /auth/callback reads and removes it',
  },
};

const sources = import.meta.glob(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

describe('browser storage keys', () => {
  it('every khanha_ key in the source is classified', () => {
    const found = new Set<string>();
    for (const text of Object.values(sources)) {
      for (const match of text.matchAll(/['"`](khanha_[a-z_]+)/g)) found.add(match[1] ?? '');
    }
    const unclassified = [...found].filter((key) => !(key in STORAGE_KEYS));
    expect(unclassified, 'classify each new key in lib/storageKeys.test.ts').toEqual([]);
  });

  describe('user-typed keys are gone once a session ends, even if their page never loaded', () => {
    beforeEach(() => {
      sessionStorage.clear();
      localStorage.clear();
      vi.resetModules();
    });

    it.each(['logout', 'clearSession'] as const)('after %s()', async (end) => {
      const userTyped = Object.keys(STORAGE_KEYS).filter(
        (k) => STORAGE_KEYS[k]?.scope === 'user-typed',
      );
      for (const key of userTyped) {
        sessionStorage.setItem(
          key,
          JSON.stringify({ state: { name: 'Alice Private' }, version: 1 }),
        );
      }
      const userData = Object.keys(STORAGE_KEYS).filter(
        (k) => STORAGE_KEYS[k]?.scope === 'user-data',
      );
      for (const key of userData)
        localStorage.setItem(key, JSON.stringify({ s1: { pickup_qr: true } }));
      const line = { lineKey: 'i1', menuItemId: 'i1', quantity: 1, options: [] };
      localStorage.setItem(
        'khanha_cart',
        JSON.stringify({
          state: { storeId: 's1', lines: [{ ...line, note: 'Alice Private' }] },
          version: 4,
        }),
      );
      // Only the always-loaded auth store: no page, no checkout chunk.
      const { useAuthStore } = await import('../features/auth/authStore');
      useAuthStore.setState({
        user: {
          id: 'u1',
          email: 'a@example.com',
          emailVerified: true,
          name: 'Alice',
          phone: null,
          role: 'CUSTOMER',
          createdAt: '2026-09-28T00:00:00.000Z',
          memberships: [],
          ownedBrands: [],
        },
        token: 't',
      });
      useAuthStore.getState()[end]();

      for (const key of userTyped) {
        expect(sessionStorage.getItem(key) ?? '', key).not.toContain('Alice Private');
      }
      for (const key of userData) expect(localStorage.getItem(key), key).toBeNull();
      // The cart itself stays; what was typed on it does not.
      expect(localStorage.getItem('khanha_cart')).toContain('"menuItemId":"i1"');
      expect(localStorage.getItem('khanha_cart')).not.toContain('Alice Private');
    });
  });
});
