import { Suspense } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../lib/logger';
import { CACHE_PREFIX } from '../lib/useResource';
import { PageBoundary } from './PageBoundary';

const reportError = vi.hoisted(() => vi.fn());
vi.mock('../lib/errorReporter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/errorReporter')>()),
  reportError,
}));
// A page chunk that fails reloads once by itself (lib/reloadPage.ts); these fakes decide whether it may.
const recovery = vi.hoisted(() => ({
  RECOVERY_DELAY_MS: 1500,
  mayAutoReload: vi.fn(() => false),
  isLeavingPage: vi.fn(() => false),
  reloadToRecover: vi.fn(() => true),
  reloadPage: vi.fn(),
}));
vi.mock('../lib/reloadPage', () => recovery);
const preventError = (event: ErrorEvent) => event.preventDefault();
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  window.addEventListener('error', preventError);
  reportError.mockClear();
  recovery.mayAutoReload.mockReset().mockReturnValue(false);
  recovery.isLeavingPage.mockReset().mockReturnValue(false);
  recovery.reloadToRecover.mockReset().mockReturnValue(true);
  recovery.reloadPage.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.removeEventListener('error', preventError);
});

function Thrower(): never {
  throw new Error('chunk load failed');
}

describe('PageBoundary', () => {
  it('renders its children when nothing fails', () => {
    render(
      <PageBoundary>
        <p>Page content</p>
      </PageBoundary>,
    );
    expect(screen.getByText('Page content')).toBeInTheDocument();
  });

  it('shows the unreachable retry state when a lazy child throws', () => {
    // React (console.error) and jsdom (a window "error" event) both report the caught throw; the
    // assertion is on the fallback UI, not the noise.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onWindowError = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener('error', onWindowError);
    render(
      <PageBoundary>
        <Thrower />
      </PageBoundary>,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText("This page didn't load")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(reportError).not.toHaveBeenCalled();
    window.removeEventListener('error', onWindowError);
    consoleError.mockRestore();
  });

  it('reports a render bug once and offers Reload with accurate copy', () => {
    const error = new Error('Cannot read properties of undefined');
    function Crash(): never {
      throw error;
    }
    render(
      <PageBoundary>
        <Crash />
      </PageBoundary>,
    );
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.queryByText(/couldn't reach the server/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    expect(reportError).toHaveBeenCalledExactlyOnceWith(error, 'render');
  });

  it.each([
    'Failed to fetch dynamically imported module: /assets/page.js',
    'Importing a module script failed.',
    'error loading dynamically imported module',
  ])('keeps chunk failures unreachable (%s)', (message) => {
    function Crash(): never {
      throw new TypeError(message);
    }
    render(
      <PageBoundary>
        <Crash />
      </PageBoundary>,
    );
    expect(screen.getByText("This page didn't load")).toBeInTheDocument();
    expect(reportError).not.toHaveBeenCalled();
  });

  it('sheet scope fails into a compact bar and leaves its sibling on screen, with a Close', () => {
    const onDismiss = vi.fn();
    function Crash(): never {
      throw new TypeError('Failed to fetch dynamically imported module: /assets/sheet.js');
    }
    render(
      <>
        <p>Board tickets</p>
        <PageBoundary scope="sheet" onDismiss={onDismiss}>
          <Crash />
        </PageBoundary>
      </>,
    );
    expect(screen.getByText('Board tickets')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent("This didn't load");
    expect(screen.getByRole('button', { name: 'Try Again' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('app scope leaves suspense to the page and has no skeleton', () => {
    function Pending(): never {
      throw new Promise(() => {});
    }
    render(
      <Suspense fallback={<p>Outer fallback</p>}>
        <PageBoundary scope="app">
          <Pending />
        </PageBoundary>
      </Suspense>,
    );
    expect(screen.getByText('Outer fallback')).toBeInTheDocument();
  });

  // A malformed response that useResource persisted would crash every later visit before the fresh fetch replaced it.
  it('drops the persisted cache on a render crash so Reload recovers, and keeps it for a chunk failure', () => {
    function Crash({ message }: { message: string }): never {
      throw new TypeError(message);
    }
    localStorage.setItem(`${CACHE_PREFIX}menu`, '{"categories":null}');
    const chunk = render(
      <PageBoundary>
        <Crash message="Failed to fetch dynamically imported module: /assets/page.js" />
      </PageBoundary>,
    );
    expect(localStorage.getItem(`${CACHE_PREFIX}menu`)).not.toBeNull();
    chunk.unmount();
    render(
      <PageBoundary>
        <Crash message="Cannot read properties of null (reading 'map')" />
      </PageBoundary>,
    );
    expect(localStorage.getItem(`${CACHE_PREFIX}menu`)).toBeNull();
    localStorage.clear();
  });

  // A render crash left no trace in the console at warn level; the message and stack stay out (they may hold PII).
  it('logs a render crash with its scope only', () => {
    const logError = vi.spyOn(logger, 'error').mockImplementation(() => {});
    function Crash(): never {
      throw new Error('Cannot read properties of undefined (reading anishka@example.com)');
    }
    render(
      <PageBoundary scope="app">
        <Crash />
      </PageBoundary>,
    );
    expect(logError).toHaveBeenCalledExactlyOnceWith('Page render failed', { scope: 'app' });
  });

  it('silent renders nothing on a crash but still reports it', () => {
    const error = new Error('Cannot read properties of null');
    function Crash(): never {
      throw error;
    }
    const { container } = render(
      <PageBoundary scope="app" silent>
        <Crash />
      </PageBoundary>,
    );
    expect(container).toBeEmptyDOMElement();
    expect(reportError).toHaveBeenCalledExactlyOnceWith(error, 'render');
  });

  // A network switch cuts a page's chunk mid-download (Chromium: ERR_NETWORK_CHANGED), and Chromium then keeps the
  // failed import for the page's life: only a reload loads it (the 2026-12-14 network-switch analysis).
  // It waits first: WebKit cancels a page's downloads when a new navigation starts, which looks like a cut chunk, and a
  // reload then dragged the person back to the page they were leaving. A page being left is gone before the wait ends.
  it('reloads once by itself after a short wait when a page chunk fails, showing the loading frame meanwhile', () => {
    vi.useFakeTimers();
    recovery.mayAutoReload.mockReturnValue(true);
    render(
      <PageBoundary>
        <Thrower />
      </PageBoundary>,
    );
    expect(screen.queryByText("This page didn't load")).not.toBeInTheDocument();
    expect(recovery.reloadToRecover).not.toHaveBeenCalled();
    vi.advanceTimersByTime(recovery.RECOVERY_DELAY_MS);
    expect(recovery.reloadToRecover).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('does not reload when the page is gone before the wait ends', () => {
    vi.useFakeTimers();
    recovery.mayAutoReload.mockReturnValue(true);
    const { unmount } = render(
      <PageBoundary>
        <Thrower />
      </PageBoundary>,
    );
    unmount();
    vi.advanceTimersByTime(recovery.RECOVERY_DELAY_MS);
    expect(recovery.reloadToRecover).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('shows the error when it may not reload by itself, and reloads once the device is back online', () => {
    render(
      <PageBoundary>
        <Thrower />
      </PageBoundary>,
    );
    expect(screen.getByText("This page didn't load")).toBeInTheDocument();
    expect(recovery.reloadToRecover).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('online'));
    expect(recovery.reloadPage).toHaveBeenCalledTimes(1);
  });

  // The person tapped a link while the failed page waited for the network: a reload now would replace that navigation and
  // keep them here (code review, 2026-12-14). The wait resumes, since a "Leave site?" prompt answered with Stay keeps the page.
  it('does not reload when the device comes back online while the page is being left, and reloads on a later reconnect', () => {
    render(
      <PageBoundary>
        <Thrower />
      </PageBoundary>,
    );
    recovery.isLeavingPage.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    expect(recovery.reloadPage).not.toHaveBeenCalled();
    recovery.isLeavingPage.mockReturnValue(false);
    window.dispatchEvent(new Event('online'));
    expect(recovery.reloadPage).toHaveBeenCalledTimes(1);
  });

  it('never reloads by itself for a sheet (the page under it stays as it was) or a render bug', () => {
    recovery.mayAutoReload.mockReturnValue(true);
    const { unmount } = render(
      <PageBoundary scope="sheet">
        <Thrower />
      </PageBoundary>,
    );
    unmount();
    function Crash(): never {
      throw new Error('boom');
    }
    render(
      <PageBoundary>
        <Crash />
      </PageBoundary>,
    );
    expect(recovery.reloadToRecover).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('online'));
    expect(recovery.reloadPage).not.toHaveBeenCalled();
  });

  // Logged once, in componentDidCatch: the recovery timer re-renders the failure (forceUpdate) and must not log it again.
  it.each([
    { when: 'it may not reload by itself', may: false, reloads: true },
    { when: 'it reloads when the wait ends', may: true, reloads: true },
    { when: 'the wait ends and the reload is refused', may: true, reloads: false },
  ])('logs a page chunk failure once, with its scope only, when $when', ({ may, reloads }) => {
    vi.useFakeTimers();
    const logError = vi.spyOn(logger, 'error').mockImplementation(() => {});
    recovery.mayAutoReload.mockReturnValue(may);
    recovery.reloadToRecover.mockReturnValue(reloads);
    render(
      <PageBoundary>
        <Thrower />
      </PageBoundary>,
    );
    act(() => {
      vi.advanceTimersByTime(recovery.RECOVERY_DELAY_MS);
    });
    expect(logError).toHaveBeenCalledExactlyOnceWith('Page chunk failed to load', {
      scope: 'page',
    });
  });

  // The listener is the page's own wait for the device: a page that is gone must not reload whatever replaced it.
  it('a failed page that is gone no longer reloads when the device is back online', () => {
    const { unmount } = render(
      <PageBoundary>
        <Thrower />
      </PageBoundary>,
    );
    unmount();
    window.dispatchEvent(new Event('online'));
    expect(recovery.reloadPage).not.toHaveBeenCalled();
  });

  // Every waiting page registers the same listener function for the same event, so one removing its own can remove all.
  it('one failed page going away does not take the online reload from another that still waits', () => {
    const first = render(
      <PageBoundary>
        <Thrower />
      </PageBoundary>,
    );
    render(
      <PageBoundary>
        <Thrower />
      </PageBoundary>,
    );
    first.unmount();
    window.dispatchEvent(new Event('online'));
    expect(recovery.reloadPage).toHaveBeenCalledTimes(1);
  });
});
