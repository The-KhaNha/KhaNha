import { afterEach, describe, expect, it } from 'vitest';
import { preconnect } from './preconnect';

const links = () => [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="preconnect"]')];

describe('preconnect', () => {
  afterEach(() => links().forEach((link) => link.remove()));

  it("opens a credentials-free connection to the URL's origin", () => {
    preconnect('https://abcd.supabase.co/auth/v1');
    expect(links().map((l) => [l.href, l.crossOrigin])).toEqual([
      ['https://abcd.supabase.co/', 'anonymous'],
    ]);
  });

  it.each([undefined, '', 'not a url', window.location.href])('adds nothing for %o', (url) => {
    preconnect(url);
    expect(links()).toEqual([]);
  });
});
