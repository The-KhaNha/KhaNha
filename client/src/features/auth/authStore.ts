import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { User } from '../../types/api';
import { logger } from '../../lib/logger';
import { safeJSONStorage } from '../../lib/safeStorage';
import { mayHaveSession } from '../../lib/supabase';
import { ApiError, loadSupabase } from '../../services/api';
import { fetchMe, register as registerRequest, signIn, signOut } from '../../services/auth';
import { forgetDevicePush } from '../notifications/notificationRules';
import { forgetShellMemory } from '../../lib/hosts';
import type { RegisterInput } from '../../services/auth';
import { clearActivity, isIdleExpired, markActive, readLastActive } from './sessionActivity';
import { clearSessionDraft } from '../../lib/sessionDraft';
import { useCheckoutDraftStore } from '../checkout/checkoutDraftStore';
import { useCheckoutKeyStore } from '../checkout/checkoutKeyStore';
import { clearSavedFeatures } from '../stores/savedFeatures';
import { clearFavouriteMemory } from '../stores/favouriteMemory';
import { useCartStore } from '../cart/cartStore';

/** The sign-up form's draft (pages/Register.tsx): typed before any account exists. */
export const REGISTER_DRAFT_KEY = 'khanha_register';
/** Forgot password's step: the address the code went to, so a reload (the mail app on a phone) keeps the code step. */
export const FORGOT_DRAFT_KEY = 'khanha_forgot';
/** The home page's search text (P12), kept for the visit. */
export const STORE_SEARCH_DRAFT_KEY = 'khanha_store_search';

interface AuthState {
  user: User | null;
  /**
   * The current Supabase access token, mirrored from supabase-js so route guards can check "signed in" synchronously.
   * API calls read the live (auto-refreshed) token from supabase-js instead.
   */
  token: string | null;
  login: (email: string, password: string) => Promise<User>;
  /** Finishes a sign-in whose session supabase-js already holds (Google, P15 part 05), as login does after signIn. */
  adoptSession: (accessToken: string) => Promise<User>;
  register: (input: RegisterInput) => Promise<User>;
  logout: () => void;
  /** Validates the stored Supabase session against GET /api/auth/me on app start. */
  hydrate: () => Promise<void>;
  /** Drops the session locally (used by the API layer on 401). */
  clearSession: () => void;
  /** Records a membership the API just granted (an accepted invite), so the guards see it without a profile reload. */
  addMembership: (membership: User['memberships'][number]) => void;
  /** Records a brand the account now owns (an accepted owner invite), for the same reason. */
  addOwnedBrand: (brand: User['ownedBrands'][number]) => void;
  /**
   * Drops a membership the API just ended (the account left the store), so the guards stop offering it. Pass the
   * `currentSessionEpoch()` read before the request: if that session has ended since, nothing is removed.
   */
  removeMembership: (storeId: string, epoch?: number) => void;
  /** Records the phone number the API just saved; `epoch` as in removeMembership. */
  setPhone: (phone: string | null, epoch: number) => void;
  /**
   * Reads the profile afresh after a change the API made (the order that saved a first phone, a proved or changed
   * email), and stores what the server answers. Best effort: a failure changes nothing; `epoch` as in removeMembership.
   * True only when a fresh profile was stored.
   */
  refreshProfile: (epoch: number) => Promise<boolean>;
}

let hydrating: Promise<void> | null = null;
/**
 * Bumped by every change the API just made (an accepted invite, a store left, a new phone number). A profile read
 * that started before one is older than it, so hydrate reads again instead of letting the late answer undo the change.
 */
let grantsVersion = 0;
/**
 * Bumped when a session ends or a new one starts (logout, clearSession, a sign-out seen by supabase-js, login). A
 * profile read that began under an older one belongs to a session that is gone and must not be written back.
 */
let sessionEpoch = 0;

/** The session a request starts under; hand it back to an action that must not outlive that session. */
export function currentSessionEpoch(): number {
  return sessionEpoch;
}

/**
 * The profile as the server has it. A change landing mid-read makes that answer stale: read again (the server has the
 * change by then). Null when the session ended meanwhile, or changes kept landing.
 */
async function readProfile(): Promise<User | null> {
  const epoch = sessionEpoch;
  for (let read = 0; read < 3; read += 1) {
    const before = grantsVersion;
    const { user } = await fetchMe();
    if (epoch !== sessionEpoch) return null;
    if (before === grantsVersion) return user;
  }
  return null;
}

/** warn, the lowest level production builds keep: a "why was I signed out?" report then has a trace. */
function logIdleExpiry(lastActive: number | null): void {
  const idleDays = lastActive === null ? null : Math.floor((Date.now() - lastActive) / 86_400_000);
  logger.warn('Session expired from inactivity', { idleDays });
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      token: null,

      async login(email, password) {
        // signIn loads the same module and puts its failure in the form; this copy would only be an unhandled rejection.
        watchAuth().catch(() => undefined);
        const session = await signIn(email, password);
        sessionEpoch += 1;
        try {
          const { user } = await fetchMe();
          set({ user, token: session.access_token });
          markActive();
          return user;
        } catch (err) {
          // Signed in to Supabase but the profile could not be loaded: don't leave a half-signed-in session behind.
          get().clearSession();
          throw err;
        }
      },

      async adoptSession(accessToken) {
        watchAuth().catch(() => undefined);
        sessionEpoch += 1;
        const epoch = sessionEpoch;
        try {
          const { user } = await fetchMe();
          // The person signed in as someone else (or out) while this read was out: leave that session alone.
          if (epoch !== sessionEpoch) return user;
          set({ user, token: accessToken });
          markActive();
          return user;
        } catch (err) {
          if (epoch === sessionEpoch) get().clearSession();
          throw err;
        }
      },

      async register(input) {
        await registerRequest(input);
        return get().login(input.email, input.password);
      },

      logout() {
        sessionEpoch += 1;
        set({ user: null, token: null });
        clearActivity();
        void signOut();
      },

      clearSession() {
        sessionEpoch += 1;
        set({ user: null, token: null });
        clearActivity();
        void signOut();
      },

      addMembership(membership) {
        const user = get().user;
        if (!user) return;
        const others = user.memberships.filter((m) => m.storeId !== membership.storeId);
        grantsVersion += 1;
        set({ user: { ...user, memberships: [...others, membership] } });
      },

      addOwnedBrand(brand) {
        const user = get().user;
        if (!user) return;
        const others = user.ownedBrands.filter((b) => b.id !== brand.id);
        grantsVersion += 1;
        set({ user: { ...user, ownedBrands: [...others, brand] } });
      },

      removeMembership(storeId, epoch) {
        const user = get().user;
        // The leave began under another session: this user's store is not the one the request left.
        if (!user || (epoch !== undefined && epoch !== sessionEpoch)) return;
        grantsVersion += 1;
        set({
          user: { ...user, memberships: user.memberships.filter((m) => m.storeId !== storeId) },
        });
      },

      setPhone(phone, epoch) {
        const user = get().user;
        if (!user || epoch !== sessionEpoch) return;
        grantsVersion += 1;
        set({ user: { ...user, phone } });
      },

      async refreshProfile(epoch) {
        // A change made under a session that has ended says nothing about this one: leave its own reads alone.
        if (epoch !== sessionEpoch) return false;
        // Bumped first: a read already in flight began before the change, so it reads again instead of winning.
        grantsVersion += 1;
        try {
          const user = await readProfile();
          if (!user || !get().user) return false;
          set({ user });
          return true;
        } catch {
          // Best effort: the persisted profile stays, and a 401 is handled in the API layer.
          return false;
        }
      },

      hydrate() {
        // One run at a time: a second call (StrictMode's double effect, a quick remount) waits for the first, so it
        // never sees a session the first run is still signing out.
        hydrating ??= runHydrate().finally(() => {
          hydrating = null;
        });
        return hydrating;

        async function runHydrate() {
          // A visitor who never signed in on this browser: nothing to check, and supabase-js stays unloaded.
          if (!get().token && !mayHaveSession()) {
            set({ user: null, token: null });
            return;
          }
          // Refreshes an expired access token when the refresh token is still valid. If supabase-js cannot load
          // (CLIENT_RELOAD_REQUIRED, a network condition, not a crash), keep the persisted session like a server that
          // is down: the first request that needs it shows Reload.
          let supabase;
          try {
            supabase = await watchAuth();
          } catch (err) {
            if (err instanceof ApiError && err.code === 'CLIENT_RELOAD_REQUIRED') return;
            throw err;
          }
          const { data, error } = await supabase.auth.getSession();
          // A refresh that could not reach the server says nothing about the session: signing out here would also drop the
          // device push subscription (forgetDevicePush). Keep the persisted session like a server that is down, unless the week of disuse has already passed.
          if (
            !data.session &&
            error?.name === 'AuthRetryableFetchError' &&
            !isIdleExpired(readLastActive())
          )
            return;
          if (!data.session) {
            set({ user: null, token: null });
            return;
          }
          // Unused for over a week on this device: sign in again (see sessionActivity.ts).
          const lastActive = readLastActive();
          if (isIdleExpired(lastActive)) {
            logIdleExpiry(lastActive);
            set({ user: null, token: null });
            clearActivity();
            await signOut();
            return;
          }
          markActive();
          set({ token: data.session.access_token });
          try {
            const user = await readProfile();
            if (user) set({ user });
          } catch (err) {
            // A 401 has already cleared the session in the API layer.
            // Any other failure (server down) keeps the persisted session so the app stays usable.
            if (err instanceof ApiError && err.status === 401) set({ user: null, token: null });
          }
        }
      },
    }),
    {
      name: 'khanha_auth',
      storage: safeJSONStorage(),
      partialize: (state) => ({ user: state.user, token: state.token }),
    },
  ),
);

let watching = false;

/**
 * Loads supabase-js and, once, keeps `token` in step with it: refreshed tokens, sign-out in another tab, or a session
 * that ended. Runs when a session may exist (hydrate) or is about to (login); anonymous visitors never load it.
 */
async function watchAuth() {
  const supabase = await loadSupabase();
  if (!watching) {
    watching = true;
    supabase.auth.onAuthStateChange((_event, session) => {
      if (session) useAuthStore.setState({ token: session.access_token });
      else {
        sessionEpoch += 1;
        useAuthStore.setState({ user: null, token: null });
      }
    });
  }
  return supabase;
}

// Coming back to an open tab counts as use: sign out if the week ran out while it sat in the background, otherwise
// restart the week.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !useAuthStore.getState().token) return;
  const lastActive = readLastActive();
  if (isIdleExpired(lastActive)) {
    logIdleExpiry(lastActive);
    useAuthStore.getState().clearSession();
  } else markActive();
});

export const selectUser = (state: AuthState) => state.user;

/**
 * What one person typed on this device never reaches the next: every user-typed draft (and the device's push
 * subscription, the saved café features) is dropped when a session ends
 * (log out, a 401, the idle expiry, a sign-out in another tab), when one starts, and when another person's replaces it. Lives here because this module is
 * always loaded; lib/storageKeys.test.ts fails for a new storage key nobody classified.
 */
useAuthStore.subscribe((state, previous) => {
  // By id: a Google callback can adopt a new person over a signed-in one; a profile update keeps the id.
  if (previous.user?.id === state.user?.id) return;
  // Every way a session ends passes here (log out, a 401, the idle expiry, a sign-out seen by supabase-js): a shared
  // phone must not keep showing the previous person's order pushes (P6.3).
  if (previous.user) void forgetDevicePush();
  useCheckoutDraftStore.getState().reset();
  // The cart is the device's and stays; the notes typed on its lines are the person's.
  useCartStore.getState().clearNotes();
  // The attempt key and its order belong to the previous person's checkout: gone from storage, not only emptied.
  useCheckoutKeyStore.getState().reset();
  useCheckoutKeyStore.persist.clearStorage();
  clearSessionDraft(REGISTER_DRAFT_KEY);
  clearSessionDraft(FORGOT_DRAFT_KEY);
  clearSessionDraft(STORE_SEARCH_DRAFT_KEY);
  // The café features were evaluated for the previous person (their role at each store).
  clearSavedFeatures();
  // How many restaurants they kept, and which suggestions they answered.
  clearFavouriteMemory();
  // The staff shell's memory names the stores the previous person works at.
  forgetShellMemory();
});
