import { afterEach, describe, expect, it, vi } from 'vitest';

// The auth client replaced supabase-js (the 22 December 2026 Slow 4G audit). Every browser already holds its session
// under supabase-js's key: a different key here would sign every phone out on the deploy that ships it.
describe('the auth client', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function load() {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://abcdefghij.supabase.co');
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
    vi.resetModules();
    return import('./supabaseClient');
  }

  it("keeps the session under supabase-js's own key, the one lib/supabase.ts looks for", async () => {
    const { SESSION_STORAGE_KEY, supabase, oauthClient } = await load();
    expect(SESSION_STORAGE_KEY).toBe('sb-abcdefghij-auth-token');
    const { mayHaveSession } = await import('./supabase');
    localStorage.setItem(SESSION_STORAGE_KEY, '{}');
    try {
      expect(mayHaveSession()).toBe(true);
    } finally {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    }
    const key = (client: { auth: unknown }) => (client.auth as { storageKey: string }).storageKey;
    expect(key(supabase)).toBe(SESSION_STORAGE_KEY);
    expect(key(oauthClient())).toBe(SESSION_STORAGE_KEY);
  });

  it("talks to the project's auth endpoint with the key as supabase-js sent it", async () => {
    const { supabase } = await load();
    const auth = supabase.auth as unknown as { url: string; headers: Record<string, string> };
    expect(auth.url).toBe('https://abcdefghij.supabase.co/auth/v1');
    expect(auth.headers).toMatchObject({
      apikey: 'sb_publishable_test',
      Authorization: 'Bearer sb_publishable_test',
    });
  });

  it('keeps a code-only session in memory, never in the stored session', async () => {
    const { isolatedClient, SESSION_STORAGE_KEY } = await load();
    const auth = isolatedClient().auth as unknown as {
      storageKey: string;
      persistSession: boolean;
    };
    expect(auth.persistSession).toBe(false);
    expect(auth.storageKey).not.toBe(SESSION_STORAGE_KEY);
  });
});
