import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PREFETCH_FRESH_MS } from '../services/stores';
import {
  AUTO_RELOAD_KEY,
  AUTO_RELOAD_WINDOW_MS,
  RECOVERY_DELAY_MS,
  isLeavingPage,
  mayAutoReload,
  reloadToRecover,
} from './reloadPage';

const bootScript =
  Object.values(
    import.meta.glob<string>('../../public/boot.js', {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  )[0] ?? '';
const indexHtml =
  Object.values(
    import.meta.glob<string>('../../index.html', { query: '?raw', import: 'default', eager: true }),
  )[0] ?? '';

// A download cut by a network switch recovers with one reload of its own (the 2026-12-14 network-switch analysis);
// a download that fails every time must show its message, never reload in a loop.
describe('reloading by itself after a failed download', () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('reloads once, then not again within the window', () => {
    const reload = vi.fn();
    const at = 1_000_000;
    expect(reloadToRecover(reload, at)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(mayAutoReload(at + AUTO_RELOAD_WINDOW_MS - 1)).toBe(false);
    expect(reloadToRecover(reload, at + 10)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(mayAutoReload(at + AUTO_RELOAD_WINDOW_MS)).toBe(true);
  });

  it('never reloads by itself while the device is offline', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const reload = vi.fn();
    expect(reloadToRecover(reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('never reloads by itself when session storage cannot record it: nothing could stop a loop', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const reload = vi.fn();
    expect(reloadToRecover(reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('never reloads by itself when session storage cannot be read: nothing would show a reload just happened', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(mayAutoReload()).toBe(false);
  });

  // PageBoundary asks while it renders and asks again when its wait ends: asking must not use the window up.
  it('only reads when asked, so the reload that follows is still allowed', () => {
    const reload = vi.fn();
    expect(mayAutoReload()).toBe(true);
    expect(mayAutoReload()).toBe(true);
    expect(sessionStorage.getItem(AUTO_RELOAD_KEY)).toBeNull();
    expect(reloadToRecover(reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  // The app waits for boot.js (deferred ahead of its module): a boot.js that stalls leaves no script to offer Try again,
  // so index.html carries its own, shown by CSS alone after the same slow limit (CodeRabbit on #282).
  it("index.html offers its own Try again by CSS, after boot.js's slow limit", () => {
    const slowMs = Number(/SLOW_MS = (\d+)/.exec(bootScript)?.[1]);
    expect(slowMs).toBeGreaterThan(0);
    expect(indexHtml).toMatch(/class="boot-late"[\s\S]*?<a href="">Try again<\/a>/);
    expect(indexHtml).toContain(`animation: boot-late 1ms ${slowMs / 1000}s forwards`);
  });

  it('shares its key, window and wait with public/boot.js, which runs before the app does', () => {
    expect(bootScript).toContain(`'${AUTO_RELOAD_KEY}'`);
    expect(bootScript).toContain(String(AUTO_RELOAD_WINDOW_MS));
    expect(bootScript).toContain(`RECOVERY_DELAY_MS = ${RECOVERY_DELAY_MS}`);
  });

  // WebKit cancels a page's downloads when a new navigation starts, which looks like a cut chunk: reloading then dragged
  // the person back to the page they had just left. A page restored from the back-forward cache can recover again.
  it('never reloads by itself while the page is being left, and may again once it is shown again', () => {
    const reload = vi.fn();
    window.dispatchEvent(new Event('beforeunload'));
    expect(reloadToRecover(reload)).toBe(false);
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('pagehide'));
    expect(reloadToRecover(reload)).toBe(false);
    window.dispatchEvent(new Event('pageshow'));
    expect(reloadToRecover(reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  // A "Leave site?" prompt (lib/useLeaveWarning.ts) answered with Stay fires beforeunload and nothing after it: the page
  // stays, so leaving only counts for the window, never for the tab's life (code review, 2026-12-14).
  it('may reload by itself again after a Leave site? prompt answered with Stay', () => {
    const reload = vi.fn();
    window.dispatchEvent(new Event('beforeunload'));
    const at = Date.now();
    expect(reloadToRecover(reload, at)).toBe(false);
    expect(reloadToRecover(reload, at + AUTO_RELOAD_WINDOW_MS)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('pageshow'));
  });

  // The `online` reloads ask this and not mayAutoReload: a reconnect reloads inside the window of an earlier automatic
  // reload and offline-to-online alike, and stops only for a page being left.
  it('knows a page is being left for the window after beforeunload or pagehide, and not after pageshow', () => {
    expect(isLeavingPage()).toBe(false);
    window.dispatchEvent(new Event('beforeunload'));
    // Read after the mark, which stores its own Date.now(): a clock that ticks in between would leave 29,999 ms at the deadline.
    const at = Date.now();
    expect(isLeavingPage(at)).toBe(true);
    expect(isLeavingPage(at + AUTO_RELOAD_WINDOW_MS)).toBe(false);
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('pagehide'));
    expect(isLeavingPage(at)).toBe(true);
    window.dispatchEvent(new Event('pageshow'));
    expect(isLeavingPage(at)).toBe(false);
  });
});

// public/boot.js is a classic script that runs before the app, so it carries its own copy of these rules. It runs here
// over the real document, with a window that records its listeners and a location whose reload can be counted.
// boot.js starts the landing page's public read before the app has downloaded (services/api.ts takes it). The paths are
// services/stores.ts's: prefetchForPath reads /stores on `/` and /stores/<ref>/menu on /s/<ref>/menu.
describe("public/boot.js's early read", () => {
  function runBoot(pathname: string, version: string | null = '1.2.3') {
    document.head.innerHTML =
      version === null ? '' : `<meta name="khanha-version" content="${version}">`;
    const fetch = vi.fn(() => Promise.resolve(new Response('{}')));
    const fakeWindow: {
      addEventListener: () => void;
      fetch: typeof fetch;
      __KHANHA_EARLY__?: unknown;
    } = {
      addEventListener: () => undefined,
      fetch,
    };
    new Function('window', 'location', bootScript)(fakeWindow, { pathname, reload: vi.fn() });
    return {
      fetch,
      fakeWindow,
      early: fakeWindow.__KHANHA_EARLY__ as
        { path: string; expires: number; controller: AbortController } | undefined,
    };
  }
  afterEach(() => {
    document.head.innerHTML = '';
    vi.useRealTimers();
  });
  beforeEach(() => vi.useFakeTimers());

  it.each([
    ['/', '/stores'],
    ['/s/campus-cafe/menu', '/stores/campus-cafe/menu'],
    ['/s/caf%C3%A9%20one/menu', '/stores/caf%C3%A9%20one/menu'],
  ])('on %s reads %s, with the build version', (pathname, path) => {
    const { fetch, early } = runBoot(pathname);
    expect(early?.path).toBe(path);
    expect(fetch).toHaveBeenCalledWith(`/api${path}`, {
      headers: { Accept: 'application/json', 'X-Client-Version': '1.2.3' },
      signal: early!.controller.signal,
    });
  });

  it('ends a read nobody took once it is stale', () => {
    const { fakeWindow, early } = runBoot('/');
    expect(early!.expires).toBe(Date.now() + PREFETCH_FRESH_MS);
    vi.advanceTimersByTime(PREFETCH_FRESH_MS - 1);
    expect(early!.controller.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(early!.controller.signal.aborted).toBe(true);
    expect(fakeWindow.__KHANHA_EARLY__).toBeUndefined();
  });

  it('leaves a taken read to the request that took it', () => {
    const { fakeWindow, early } = runBoot('/');
    fakeWindow.__KHANHA_EARLY__ = undefined; // services/api.ts takes it
    vi.advanceTimersByTime(PREFETCH_FRESH_MS);
    expect(early!.controller.signal.aborted).toBe(false);
  });

  it.each(['/s/campus-cafe', '/orders', '/s/%/menu'])('reads nothing early on %s', (pathname) => {
    expect(runBoot(pathname).fetch).not.toHaveBeenCalled();
  });

  it('reads nothing without the version to send (an outdated read would be refused)', () => {
    expect(runBoot('/', null).fetch).not.toHaveBeenCalled();
  });

  // Each other origin costs a phone on a slow link its own DNS, TCP and TLS before a byte (Google Fonts took two).
  it('index.html loads nothing from another origin', () => {
    expect(indexHtml.match(/(?:src|href)="(?:https?:)?\/\/[^"]+"/g) ?? []).toEqual([]);
  });

  it('index.html names the version for it', () => {
    expect(indexHtml).toContain('<meta name="khanha-version" content="%VITE_APP_VERSION%" />');
  });
});

describe('public/boot.js when the app code fails to download', () => {
  type Listener = (event: unknown) => void;
  const moduleScript = () => Object.assign(document.createElement('script'), { type: 'module' });

  function runBoot() {
    const listeners: Record<string, Listener[]> = {};
    const fakeWindow = {
      addEventListener: (type: string, listener: Listener) => {
        (listeners[type] ??= []).push(listener);
      },
    };
    const location = { reload: vi.fn() };
    new Function('window', 'location', bootScript)(fakeWindow, location);
    const fire = (type: string, event: unknown = {}) =>
      listeners[type]?.forEach((listener) => listener(event));
    return { location, fire };
  }
  const retryBox = () => document.querySelector('#root > .boot .boot-fail');

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="root"><div class="boot"></div></div>';
  });
  afterEach(() => {
    document.body.innerHTML = '';
    sessionStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // Running, it takes over from index.html's CSS-only Try again, so the two are never shown together.
  it("marks the boot frame so index.html's own Try again gives way", () => {
    runBoot();
    expect(document.querySelector('#root > .boot')?.classList.contains('boot-js')).toBe(true);
  });

  it('reloads once, only after the wait, and records it', () => {
    const { location, fire } = runBoot();
    fire('error', { target: moduleScript() });
    vi.advanceTimersByTime(RECOVERY_DELAY_MS - 1);
    expect(location.reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(location.reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(AUTO_RELOAD_KEY)).toBe(String(Date.now()));
  });

  // The listener sees every resource error on the page: a food photo that fails must not reload the app.
  it('ignores a failed image or classic script, and a failure once the app has replaced the boot frame', () => {
    const { location, fire } = runBoot();
    fire('error', { target: document.createElement('img') });
    fire('error', { target: document.createElement('script') });
    document.body.innerHTML = '<div id="root"></div>';
    fire('error', { target: moduleScript() });
    vi.advanceTimersByTime(RECOVERY_DELAY_MS * 2);
    expect(location.reload).not.toHaveBeenCalled();
    expect(retryBox()).toBeNull();
  });

  it.each([
    {
      why: 'the device is offline',
      arrange: () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false),
    },
    {
      why: 'it already reloaded in the window',
      arrange: () => sessionStorage.setItem(AUTO_RELOAD_KEY, String(Date.now())),
    },
    {
      why: 'session storage cannot be read',
      arrange: () =>
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
          throw new Error('blocked');
        }),
    },
  ])('offers Try again instead of reloading when $why', ({ arrange }) => {
    arrange();
    const { location, fire } = runBoot();
    fire('error', { target: moduleScript() });
    vi.advanceTimersByTime(RECOVERY_DELAY_MS);
    expect(location.reload).not.toHaveBeenCalled();
    expect(retryBox()).toHaveAttribute('role', 'alert');
    retryBox()?.querySelector('button')?.click();
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  it('reloads once the device is back online after it offered Try again', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { location, fire } = runBoot();
    fire('error', { target: moduleScript() });
    vi.advanceTimersByTime(RECOVERY_DELAY_MS);
    fire('online');
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  // The person tapped a link after the frame offered Try again: the reconnect's reload would replace that navigation.
  it.each(['beforeunload', 'pagehide'])(
    'does not reload when the device comes back online while the page is being left (%s)',
    (leaving) => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const { location, fire } = runBoot();
      fire('error', { target: moduleScript() });
      vi.advanceTimersByTime(RECOVERY_DELAY_MS);
      fire(leaving);
      fire('online');
      expect(location.reload).not.toHaveBeenCalled();
    },
  );

  it.each(['beforeunload', 'pagehide'])(
    'neither reloads nor offers anything when the page is left (%s) during the wait',
    (leaving) => {
      const { location, fire } = runBoot();
      fire('error', { target: moduleScript() });
      fire(leaving);
      vi.advanceTimersByTime(RECOVERY_DELAY_MS);
      expect(location.reload).not.toHaveBeenCalled();
      expect(retryBox()).toBeNull();
    },
  );

  it('recovers again for a page the back-forward cache shows again', () => {
    const { location, fire } = runBoot();
    fire('pagehide');
    fire('pageshow');
    fire('error', { target: moduleScript() });
    vi.advanceTimersByTime(RECOVERY_DELAY_MS);
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  it('offers Try again to a load that only crawls, once the slow limit passes', () => {
    runBoot();
    vi.advanceTimersByTime(19999);
    expect(retryBox()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(retryBox()).toHaveTextContent('taking longer than usual');
  });
});
