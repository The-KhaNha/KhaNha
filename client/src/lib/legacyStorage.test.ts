import { afterEach, describe, expect, it } from 'vitest';
import { moveLegacyStorage } from './legacyStorage';

// The old prefix (scripts/ci/old-name.test.mjs lets this file and the module name it).
const OLD = 'fp_';

describe('moveLegacyStorage (the rename to khanha_, PR 329)', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('moves in-flight state to its new key, so a checkout replays its attempt and push can still unsubscribe', () => {
    localStorage.setItem(`${OLD}checkout_key`, '{"key":"k1","status":"pending"}');
    localStorage.setItem(`${OLD}push_subscription`, 'sub-7');
    localStorage.setItem(`${OLD}last_active`, '1700000000000');
    sessionStorage.setItem(`${OLD}oauth_next`, '/join/abc');
    moveLegacyStorage([localStorage, sessionStorage]);
    expect(localStorage.getItem('khanha_checkout_key')).toBe('{"key":"k1","status":"pending"}');
    expect(localStorage.getItem('khanha_push_subscription')).toBe('sub-7');
    expect(localStorage.getItem('khanha_last_active')).toBe('1700000000000');
    expect(sessionStorage.getItem('khanha_oauth_next')).toBe('/join/abc');
  });

  it('leaves nothing under the old keys, personal data included, so sign-out clears it under the new ones', () => {
    localStorage.setItem(`${OLD}auth`, '{"user":{"name":"Ravi"}}');
    sessionStorage.setItem(`${OLD}checkout`, '{"name":"Ravi","phone":"+919800000000"}');
    moveLegacyStorage([localStorage, sessionStorage]);
    const left = [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) =>
      k.startsWith(OLD),
    );
    expect(left).toEqual([]);
    expect(sessionStorage.getItem('khanha_checkout')).toContain('Ravi');
  });

  it('never overwrites a value the new build already stored', () => {
    localStorage.setItem(`${OLD}cart`, '{"old":true}');
    localStorage.setItem('khanha_cart', '{"new":true}');
    moveLegacyStorage([localStorage]);
    expect(localStorage.getItem('khanha_cart')).toBe('{"new":true}');
    expect(localStorage.getItem(`${OLD}cart`)).toBeNull();
  });

  it('drops old cached responses instead of moving them (they are refetched under the new prefix)', () => {
    localStorage.setItem(`${OLD}cache:v12:menu:cafe`, '{}');
    moveLegacyStorage([localStorage]);
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it('carries on when storage refuses', () => {
    const blocked = {
      get length(): number {
        throw new Error('blocked');
      },
    } as unknown as Storage;
    expect(() => moveLegacyStorage([blocked])).not.toThrow();
  });
});

describe('main.tsx', () => {
  it('imports the move before anything else, so no store has read storage yet', async () => {
    const source = Object.values(
      import.meta.glob<string>('../main.tsx', { query: '?raw', import: 'default', eager: true }),
    )[0];
    const firstImport = source?.split('\n').find((line) => line.startsWith('import '));
    expect(firstImport).toBe("import './lib/legacyStorage';");
  });
});
