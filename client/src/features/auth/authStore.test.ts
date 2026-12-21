import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import type { User } from '../../types/api';
import { signIn } from '../../services/auth';
import { fillStorage } from '../../test/storage';
import { SESSION_IDLE_TTL_MS, markActive, readLastActive } from './sessionActivity';

const DAY = 24 * 60 * 60 * 1000;

const signOut = vi.fn(async () => {});
const me: User = {
  id: 'u1',
  name: 'Test',
  email: 't@example.test',
  emailVerified: true,
  phone: null,
  role: 'CUSTOMER',
  createdAt: '2026-09-27T00:00:00Z',
  memberships: [],
  ownedBrands: [],
};
// No session unless a case gives one; fetchMe answers `me` unless a case says otherwise.
const session = vi.hoisted(() => ({
  current: null as { access_token: string } | null,
  error: null as Error | null,
}));
const fetchMe = vi.hoisted(() => vi.fn());
vi.mock('../../lib/supabase', () => ({
  getSupabase: async () => ({
    auth: {
      getSession: async () => ({ data: { session: session.current }, error: session.error }),
      onAuthStateChange: () => {},
    },
  }),
  mayHaveSession: () => true,
}));
vi.mock('../../services/auth', () => ({
  fetchMe: () => fetchMe(),
  signIn: vi.fn(),
  signOut: () => signOut(),
  register: vi.fn(),
}));
const forgetDevicePush = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('../notifications/notificationRules', () => ({ forgetDevicePush }));
vi.mock('../../services/api', () => ({
  ApiError: class ApiError extends Error {},
  loadSupabase: async () => (await import('../../lib/supabase')).getSupabase(),
}));

// A visibilitychange listener is registered once, as a side effect of importing this module.
const { useAuthStore, currentSessionEpoch } = await import('./authStore');

beforeEach(() => {
  fetchMe.mockReset();
  fetchMe.mockResolvedValue({ user: me });
});

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
}

function fireVisibilityChange() {
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('authStore: visibilitychange idle check', () => {
  afterEach(() => {
    localStorage.clear();
    signOut.mockClear();
    useAuthStore.setState({ user: null, token: null });
    setHidden(false);
  });

  it('signs out a signed-in tab that comes back into view after more than a week idle', () => {
    useAuthStore.setState({ user: me, token: 'tok' });
    markActive(Date.now() - SESSION_IDLE_TTL_MS - 60_000);

    setHidden(false);
    fireVisibilityChange();

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState()).toMatchObject({ user: null, token: null });
    expect(readLastActive()).toBeNull();
  });

  it('does nothing while the tab is still hidden, even past the idle limit', () => {
    useAuthStore.setState({ user: me, token: 'tok' });
    markActive(Date.now() - SESSION_IDLE_TTL_MS - 60_000);

    setHidden(true);
    fireVisibilityChange();

    expect(signOut).not.toHaveBeenCalled();
    expect(useAuthStore.getState()).toMatchObject({ user: me, token: 'tok' });
  });

  it('restarts the week (marks active) for a tab used within the last week', () => {
    useAuthStore.setState({ user: me, token: 'tok' });
    const yesterday = Date.now() - DAY;
    markActive(yesterday);

    setHidden(false);
    fireVisibilityChange();

    expect(signOut).not.toHaveBeenCalled();
    expect(useAuthStore.getState()).toMatchObject({ user: me, token: 'tok' });
    expect(readLastActive()!).toBeGreaterThan(yesterday);
  });

  it('does nothing when nobody is signed in (no token)', () => {
    markActive(Date.now() - SESSION_IDLE_TTL_MS - 60_000);
    setHidden(false);
    fireVisibilityChange();
    expect(signOut).not.toHaveBeenCalled();
  });
});

// A full quota (older iOS private mode, some WebViews) made every set() throw through zustand's persist: a correct
// password showed "Something went wrong." and the catch's clearSession() threw again.
describe('authStore with browser storage full', () => {
  let full: ReturnType<typeof fillStorage>;
  beforeEach(() => {
    full = fillStorage();
  });
  afterEach(() => {
    full.mockRestore();
    localStorage.clear();
    useAuthStore.setState({ user: null, token: null });
  });

  it('login signs in (in memory)', async () => {
    vi.mocked(signIn).mockResolvedValueOnce({ access_token: 'tok' } as Session);
    await expect(useAuthStore.getState().login('t@example.test', 'pw')).resolves.toEqual(me);
    expect(useAuthStore.getState()).toMatchObject({ user: me, token: 'tok' });
    expect(full).toHaveBeenCalled();
  });

  it('hydrate and clearSession do not throw', async () => {
    await expect(useAuthStore.getState().hydrate()).resolves.toBeUndefined();
    useAuthStore.setState({ user: me, token: 'tok' });
    expect(() => useAuthStore.getState().clearSession()).not.toThrow();
    expect(useAuthStore.getState()).toMatchObject({ user: null, token: null });
  });
});

describe('authStore.addOwnedBrand', () => {
  const brand = { id: 'b1', name: 'Waffles', slug: 'waffles' };

  it('a profile read that started before an accepted invite reads again, so the new brand stays', async () => {
    session.current = { access_token: 'tok' };
    markActive();
    useAuthStore.setState({ user: me, token: 'tok' });
    // The first answer was read on the server before the accept: it has no brand. The accept lands meanwhile.
    fetchMe
      .mockImplementationOnce(async () => {
        useAuthStore.getState().addOwnedBrand(brand);
        return { user: me };
      })
      .mockResolvedValueOnce({ user: { ...me, ownedBrands: [brand] } });
    try {
      await useAuthStore.getState().hydrate();
      expect(useAuthStore.getState().user?.ownedBrands).toEqual([brand]);
      expect(fetchMe).toHaveBeenCalledTimes(2);
    } finally {
      session.current = null;
      localStorage.clear();
    }
  });

  it('adds the brand once', () => {
    useAuthStore.setState({ user: { ...me, ownedBrands: [] }, token: 't' });
    useAuthStore.getState().addOwnedBrand(brand);
    useAuthStore.getState().addOwnedBrand(brand);
    expect(useAuthStore.getState().user?.ownedBrands).toEqual([brand]);
  });

  it('does nothing when nobody is signed in', () => {
    useAuthStore.setState({ user: null, token: null });
    useAuthStore.getState().addOwnedBrand(brand);
    expect(useAuthStore.getState().user).toBeNull();
  });
});

describe('authStore.addMembership', () => {
  const cafe = { storeId: 's1', storeSlug: 'cafe', storeName: 'Cafe', role: 'STAFF' as const };

  it('adds the store once, replacing an older role there', () => {
    useAuthStore.setState({ user: { ...me, memberships: [cafe] }, token: 't' });
    useAuthStore.getState().addMembership({ ...cafe, role: 'MANAGER' });
    expect(useAuthStore.getState().user?.memberships).toEqual([{ ...cafe, role: 'MANAGER' }]);
  });

  it('does nothing when nobody is signed in', () => {
    useAuthStore.setState({ user: null, token: null });
    useAuthStore.getState().addMembership(cafe);
    expect(useAuthStore.getState().user).toBeNull();
  });
});
describe('authStore.removeMembership', () => {
  const cafe = { storeId: 's1', storeSlug: 'cafe', storeName: 'Cafe', role: 'STAFF' as const };
  const deli = { storeId: 's2', storeSlug: 'deli', storeName: 'Deli', role: 'MANAGER' as const };

  it('a profile read that started before the store was left reads again, so the store stays gone', async () => {
    session.current = { access_token: 'tok' };
    markActive();
    useAuthStore.setState({ user: { ...me, memberships: [cafe, deli] }, token: 'tok' });
    // The first answer was read on the server before the leave: it still has the store. The leave lands meanwhile.
    fetchMe
      .mockImplementationOnce(async () => {
        useAuthStore.getState().removeMembership('s1');
        return { user: { ...me, memberships: [cafe, deli] } };
      })
      .mockResolvedValueOnce({ user: { ...me, memberships: [deli] } });
    try {
      await useAuthStore.getState().hydrate();
      expect(useAuthStore.getState().user?.memberships).toEqual([deli]);
      expect(fetchMe).toHaveBeenCalledTimes(2);
    } finally {
      session.current = null;
      localStorage.clear();
    }
  });

  it('drops the store when the session that started the leave is still current', () => {
    useAuthStore.setState({ user: { ...me, memberships: [cafe, deli] }, token: 'tok' });
    const epoch = currentSessionEpoch();
    useAuthStore.getState().removeMembership('s1', epoch);
    expect(useAuthStore.getState().user?.memberships).toEqual([deli]);
  });

  it('leaves another account alone when the session that started the leave has ended', () => {
    useAuthStore.setState({ user: { ...me, memberships: [cafe, deli] }, token: 'tok' });
    const epoch = currentSessionEpoch();
    // The first account signs out and a second one, with a membership at the same store, signs in.
    useAuthStore.getState().logout();
    useAuthStore.setState({ user: { ...me, id: 'u2', memberships: [cafe] }, token: 'tok2' });
    useAuthStore.getState().removeMembership('s1', epoch);
    expect(useAuthStore.getState().user?.memberships).toEqual([cafe]);
  });

  it('does nothing when nobody is signed in', () => {
    useAuthStore.setState({ user: null, token: null });
    useAuthStore.getState().removeMembership('s1');
    expect(useAuthStore.getState().user).toBeNull();
  });
});

describe('authStore.setPhone', () => {
  it('records the number, but never on an account that signed in since', () => {
    useAuthStore.setState({ user: me, token: 'tok' });
    const epoch = currentSessionEpoch();
    useAuthStore.getState().setPhone('9123456780', epoch);
    expect(useAuthStore.getState().user?.phone).toBe('9123456780');
    useAuthStore.getState().logout();
    useAuthStore.setState({ user: { ...me, id: 'u2', phone: null }, token: 'tok2' });
    useAuthStore.getState().setPhone('9123456780', epoch);
    expect(useAuthStore.getState().user?.phone).toBeNull();
  });
});

describe('authStore.adoptSession: a newer session wins', () => {
  it('does not overwrite it with a late success, nor sign it out on a late failure', async () => {
    const other = { ...me, id: 'u2' };
    let release: (value: { user: User }) => void = () => {};
    let fail: (reason: Error) => void = () => {};
    fetchMe
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)))
      .mockResolvedValueOnce({ user: other });
    const lateOk = useAuthStore.getState().adoptSession('a');
    const lateFail = useAuthStore.getState().adoptSession('b');
    await useAuthStore.getState().adoptSession('c');
    signOut.mockClear();
    release({ user: me });
    await lateOk;
    expect(useAuthStore.getState().user?.id).toBe('u2');
    fail(new Error('down'));
    await expect(lateFail).rejects.toThrow('down');
    expect(useAuthStore.getState().user?.id).toBe('u2');
    expect(signOut).not.toHaveBeenCalled();
  });
});

describe('authStore.refreshProfile', () => {
  it('stores what the server answers, and a hydrate read started before it does not win', async () => {
    session.current = { access_token: 'tok' };
    markActive();
    useAuthStore.setState({ user: me, token: 'tok' });
    const epoch = currentSessionEpoch();
    // A hydrate read began before the order (phone still null); the refresh starts after it and answers with the phone.
    let releaseStale: (value: { user: User }) => void = () => {};
    fetchMe
      .mockImplementationOnce(() => new Promise((resolve) => (releaseStale = resolve)))
      .mockResolvedValue({ user: { ...me, phone: '+919123456780' } });
    try {
      const hydrating = useAuthStore.getState().hydrate();
      await vi.waitFor(() => expect(fetchMe).toHaveBeenCalledTimes(1));
      await useAuthStore.getState().refreshProfile(epoch);
      releaseStale({ user: me });
      await hydrating;
      expect(useAuthStore.getState().user?.phone).toBe('+919123456780');
    } finally {
      session.current = null;
      localStorage.clear();
    }
  });

  it('does not undo a number saved while its read was in flight', async () => {
    useAuthStore.setState({ user: me, token: 'tok' });
    const epoch = currentSessionEpoch();
    let release: (value: { user: User }) => void = () => {};
    fetchMe
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
      .mockResolvedValue({ user: { ...me, phone: '9876543210' } });
    const refreshing = useAuthStore.getState().refreshProfile(epoch);
    useAuthStore.getState().setPhone('9876543210', epoch);
    release({ user: { ...me, phone: '+919123456780' } });
    await refreshing;
    expect(useAuthStore.getState().user?.phone).toBe('9876543210');
  });

  it('reads again when a store is left meanwhile, so neither change is lost', async () => {
    const at = (storeId: string) => ({
      id: `m-${storeId}`,
      role: 'STAFF' as const,
      storeId,
      storeSlug: storeId,
      storeName: storeId,
    });
    useAuthStore.setState({ user: { ...me, memberships: [at('left')] }, token: 'tok' });
    const epoch = currentSessionEpoch();
    let release: (value: { user: User }) => void = () => {};
    fetchMe
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
      .mockResolvedValueOnce({ user: { ...me, memberships: [at('joined')] } });
    const refreshing = useAuthStore.getState().refreshProfile(epoch);
    useAuthStore.getState().removeMembership('left', epoch);
    release({ user: { ...me, memberships: [at('left'), at('joined')] } });
    await refreshing;
    expect(useAuthStore.getState().user?.memberships.map((m) => m.storeId)).toEqual(['joined']);
  });

  it('from a session that ended, it leaves the read of the new session alone', async () => {
    useAuthStore.setState({ user: me, token: 'tok' });
    const old = currentSessionEpoch();
    useAuthStore.getState().logout();
    useAuthStore.setState({ user: { ...me, id: 'u2' }, token: 'tok2' });
    fetchMe.mockClear();
    let release: (value: { user: User }) => void = () => {};
    fetchMe.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const refreshing = useAuthStore.getState().refreshProfile(currentSessionEpoch());
    await useAuthStore.getState().refreshProfile(old);
    release({ user: { ...me, id: 'u2', phone: '+919123456780' } });
    await refreshing;
    expect(fetchMe).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().user?.phone).toBe('+919123456780');
  });

  it('changes nothing, and says so, when the read fails or the session ended meanwhile', async () => {
    useAuthStore.setState({ user: me, token: 'tok' });
    const epoch = currentSessionEpoch();
    fetchMe.mockRejectedValueOnce(new Error('offline'));
    await expect(useAuthStore.getState().refreshProfile(epoch)).resolves.toBe(false);
    expect(useAuthStore.getState().user).toEqual(me);
    useAuthStore.getState().logout();
    useAuthStore.setState({ user: { ...me, id: 'u2' }, token: 'tok2' });
    fetchMe.mockResolvedValueOnce({ user: { ...me, phone: '+919123456780' } });
    await expect(useAuthStore.getState().refreshProfile(epoch)).resolves.toBe(false);
    expect(useAuthStore.getState().user?.phone).toBeNull();
  });

  it('says true only once a fresh profile is stored', async () => {
    useAuthStore.setState({ user: me, token: 'tok' });
    fetchMe.mockResolvedValueOnce({ user: { ...me, email: 'new@example.test' } });
    await expect(useAuthStore.getState().refreshProfile(currentSessionEpoch())).resolves.toBe(true);
    expect(useAuthStore.getState().user?.email).toBe('new@example.test');
  });
});

describe('authStore: sign-out ends push on this device', () => {
  // A shared phone must not keep showing the previous person's orders (P6.3).
  it.each(['logout', 'clearSession'] as const)('%s drops the device push subscription', (end) => {
    forgetDevicePush.mockClear();
    useAuthStore.setState({ user: me, token: 'tok' });
    useAuthStore.getState()[end]();
    expect(forgetDevicePush).toHaveBeenCalledTimes(1);
  });

  it('a sign-out seen by supabase-js (a revoked session) drops it too, and a sign-in does not', () => {
    forgetDevicePush.mockClear();
    useAuthStore.setState({ user: null, token: null });
    useAuthStore.setState({ user: me, token: 'tok' });
    expect(forgetDevicePush).not.toHaveBeenCalled();
    // What watchAuth's onAuthStateChange does when the session is gone.
    useAuthStore.setState({ user: null, token: null });
    expect(forgetDevicePush).toHaveBeenCalledTimes(1);
  });
});

describe('authStore.hydrate: sign-out while the profile read is out', () => {
  it('does not write the late profile back after clearSession', async () => {
    session.current = { access_token: 'tok' };
    markActive();
    useAuthStore.setState({ user: null, token: 'tok' });
    fetchMe.mockImplementationOnce(async () => {
      useAuthStore.getState().clearSession();
      return { user: me };
    });
    try {
      await useAuthStore.getState().hydrate();
      expect(useAuthStore.getState().user).toBeNull();
      expect(useAuthStore.getState().token).toBeNull();
    } finally {
      session.current = null;
      localStorage.clear();
    }
  });
});

describe('authStore.hydrate: a flaky connection is not a sign-out', () => {
  // supabase-js answers getSession with no session and an AuthRetryableFetchError when the refresh of an expired
  // access token could not reach the server; the refresh token is still good. Treating that as signed out dropped the
  // device's push subscription on every cold start without a connection.
  it('keeps the persisted session and the push subscription when the refresh cannot reach the server', async () => {
    forgetDevicePush.mockClear();
    useAuthStore.setState({ user: me, token: 'tok' });
    forgetDevicePush.mockClear();
    session.current = null;
    session.error = Object.assign(new Error('fetch failed'), { name: 'AuthRetryableFetchError' });
    try {
      await useAuthStore.getState().hydrate();
    } finally {
      session.error = null;
    }
    expect(useAuthStore.getState().user).toEqual(me);
    expect(forgetDevicePush).not.toHaveBeenCalled();
  });

  it('still signs out an idle session when the refresh cannot reach the server', async () => {
    useAuthStore.setState({ user: me, token: 'tok' });
    markActive(Date.now() - SESSION_IDLE_TTL_MS - 1000);
    session.current = null;
    session.error = Object.assign(new Error('fetch failed'), { name: 'AuthRetryableFetchError' });
    try {
      await useAuthStore.getState().hydrate();
    } finally {
      session.error = null;
      localStorage.clear();
    }
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().token).toBeNull();
  });
});
