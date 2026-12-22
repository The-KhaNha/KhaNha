import { beforeEach, describe, expect, it } from 'vitest';
import { OAUTH_NEXT_KEY, takeOAuthNext } from './oauthNext';

describe('takeOAuthNext', () => {
  beforeEach(() => sessionStorage.clear());

  it('returns a same-origin path and forgets it', () => {
    sessionStorage.setItem(OAUTH_NEXT_KEY, '/orders');
    expect(takeOAuthNext()).toBe('/orders');
    expect(sessionStorage.getItem(OAUTH_NEXT_KEY)).toBeNull();
  });

  it('rejects a tab-obfuscated protocol-relative path', () => {
    sessionStorage.setItem(OAUTH_NEXT_KEY, '/\t/evil.example');
    expect(takeOAuthNext()).toBeNull();
  });
});
