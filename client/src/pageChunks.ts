import { createElement, lazy, type ComponentType } from 'react';

/**
 * A code-split page that renders without suspending once its chunk is in memory, and that a screen can start early.
 *
 * Why not plain `lazy()`: React 19 holds a committed Suspense fallback for at least 300 ms, and the app opens a new
 * boundary on every route (`PageBoundary key={pathname}`), so a plain lazy page suspended on its first render even
 * with its chunk loaded. The tap into an order took 560 ms instead of 282 ms though the Orders list had prefetched it
 * (the 2026-12-14 perf A/B). Here `Page` renders the loaded component directly and only falls back to `lazy()` while
 * the chunk is still on its way.
 */
export function lazyPage(load: () => Promise<ComponentType>): {
  Page: ComponentType;
  /** Starts the download. A failure is left to the route, which reports it when it renders (PageBoundary). */
  prefetch: () => Promise<void>;
} {
  let ready: ComponentType | null = null;
  const start = () =>
    load().then((component) => {
      ready = component;
      return component;
    });
  const Lazy = lazy(() => start().then((component) => ({ default: component })));
  function Page() {
    return createElement(ready ?? Lazy);
  }
  return {
    Page,
    prefetch: () =>
      start().then(
        () => undefined,
        () => undefined,
      ),
  };
}

/** The order page: the Orders list starts it, since the next tap there is usually into an order. */
export const orderPage = lazyPage(() => import('./pages/Order').then((m) => m.OrderPage));
