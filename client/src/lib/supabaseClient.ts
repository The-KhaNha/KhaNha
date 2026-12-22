import { createClient } from '@supabase/supabase-js';
import { deviceClockFetch } from './deviceClockFetch';
import { runtimeEnv } from './runtimeEnv';

// The web image's runtime values, else client/.env.<mode> (see client/.env.example); vite.config.ts refuses to build
// a normal mode without them.
const url = runtimeEnv.supabaseUrl;
const publishableKey = runtimeEnv.supabasePublishableKey;

if (!url || !publishableKey) {
  throw new Error(
    'VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY must be set. See client/.env.example.',
  );
}
// Checked above; kept as strings so the functions below need no check of their own.
const projectUrl: string = url;
const key: string = publishableKey;

/**
 * Load through getSupabase() in lib/supabase.ts, never import directly: this module pulls in supabase-js (~59 KB gzip),
 * which the public pages must not wait for. Used only for signing in and out. supabase-js keeps the session in localStorage and refreshes the access token
 * before it expires (by the device's clock: deviceClockFetch). All data comes from the API; the publishable key cannot
 * read or write any table (RLS).
 */
export const supabase = createClient(projectUrl, key, {
  global: { fetch: deviceClockFetch },
  // Nothing signs in through a link any more (codes for resets and email changes; Google finishes on /auth/callback
  // with oauthClient), so a ?code= in the URL is never this client's to spend.
  auth: { detectSessionInUrl: false },
});

/**
 * Google sign-in (P15 part 05) with PKCE: the verifier and then the session go to the same storage key as `supabase`,
 * so the session it makes is the browser's session. pages/AuthCallback.tsx spends the code once; nothing else does.
 */
export function oauthClient() {
  return createClient(projectUrl, key, {
    global: { fetch: deviceClockFetch },
    auth: { flowType: 'pkce', detectSessionInUrl: false, autoRefreshToken: false },
  });
}

/**
 * A client whose session lives in memory only, for one emailed code (a password reset, an email proof): the code's
 * session never replaces the one this browser stores, and a session another tab stores meanwhile is never the one the
 * code acts on.
 */
export function isolatedClient() {
  return createClient(projectUrl, key, {
    global: { fetch: deviceClockFetch },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'khanha-password-reset',
    },
  });
}
