import { AuthClient, type GoTrueClient, type GoTrueClientOptions } from '@supabase/auth-js';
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
 * Only sign-in is used here (all data comes from the API; the publishable key cannot read or write any table, RLS), so
 * this is Supabase's auth client alone, not supabase-js: that also carried the database, storage and realtime clients,
 * about 28 KB of gzip a signed-in phone had to download first (the 22 December 2026 Slow 4G audit). It is set up the
 * way supabase-js set it up: the same endpoint, the key in `apikey` and as the bearer, and the same storage key, so a
 * session stored before the change is still the session after it.
 */
export type AuthOnlyClient = { auth: GoTrueClient };

const authUrl = new URL('auth/v1', projectUrl.endsWith('/') ? projectUrl : `${projectUrl}/`).href;
/** supabase-js's own key, `sb-<project ref>-auth-token` (lib/supabase.ts SESSION_KEY reads it without loading this). */
export const SESSION_STORAGE_KEY = `sb-${new URL(projectUrl).hostname.split('.')[0]}-auth-token`;

function authClient(options: GoTrueClientOptions): AuthOnlyClient {
  return {
    auth: new AuthClient({
      url: authUrl,
      headers: { Authorization: `Bearer ${key}`, apikey: key },
      storageKey: SESSION_STORAGE_KEY,
      // supabase-js's defaults; deviceClockFetch refreshes the token by the device's clock.
      autoRefreshToken: true,
      persistSession: true,
      flowType: 'implicit',
      fetch: deviceClockFetch,
      ...options,
    }),
  };
}

/**
 * Load through getSupabase() in lib/supabase.ts, never import directly: the public pages must not wait for this
 * chunk. The client keeps the session in localStorage and refreshes the access token before it expires.
 */
export const supabase = authClient({
  // Nothing signs in through a link any more (codes for resets and email changes; Google finishes on /auth/callback
  // with oauthClient), so a ?code= in the URL is never this client's to spend.
  detectSessionInUrl: false,
});

/**
 * Google sign-in (P15 part 05) with PKCE: the verifier and then the session go to the same storage key as `supabase`,
 * so the session it makes is the browser's session. pages/AuthCallback.tsx spends the code once; nothing else does.
 */
export function oauthClient(): AuthOnlyClient {
  return authClient({ flowType: 'pkce', detectSessionInUrl: false, autoRefreshToken: false });
}

/**
 * A client whose session lives in memory only, for one emailed code (a password reset, an email proof): the code's
 * session never replaces the one this browser stores, and a session another tab stores meanwhile is never the one the
 * code acts on.
 */
export function isolatedClient(): AuthOnlyClient {
  return authClient({
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    storageKey: 'khanha-password-reset',
  });
}
