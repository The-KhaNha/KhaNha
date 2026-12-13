import { act, render, screen } from '@testing-library/react';
import { lazy, Suspense, type ComponentType } from 'react';
import { describe, expect, it } from 'vitest';
import { lazyPage } from './pageChunks';

const Content = () => <p>Order content</p>;
const loaded = (): Promise<ComponentType> => Promise.resolve(Content);

function renderInBoundary(Page: ComponentType) {
  return render(
    <Suspense fallback={<p>Loading page</p>}>
      <Page />
    </Suspense>,
  );
}

// React 19 holds a committed Suspense fallback for at least 300 ms, and the app opens a new boundary on every route
// (PageBoundary key={pathname}): a plain lazy() page suspended on its first render even with its chunk in memory, so
// the tap into an order took 560 ms instead of 282 ms though the Orders list had prefetched it (2026-12-14 perf A/B).
describe('lazyPage', () => {
  it('renders a page whose chunk is already loaded on the first pass, never showing the fallback', async () => {
    const page = lazyPage(loaded);
    await act(async () => {
      await page.prefetch();
    });
    renderInBoundary(page.Page);
    expect(screen.getByText('Order content')).toBeInTheDocument();
    expect(screen.queryByText('Loading page')).not.toBeInTheDocument();
  });

  it('still loads a page nobody prefetched, through the boundary', async () => {
    renderInBoundary(lazyPage(loaded).Page);
    expect(await screen.findByText('Order content')).toBeInTheDocument();
  });

  it('a plain lazy() page suspends even when its module is loaded: the reason lazyPage exists', async () => {
    await loaded();
    const Plain = lazy(() => loaded().then((c) => ({ default: c })));
    renderInBoundary(Plain);
    expect(screen.getByText('Loading page')).toBeInTheDocument();
  });

  it('swallows a failed prefetch: the route reports it when it renders', async () => {
    const page = lazyPage(() => Promise.reject(new Error('offline')));
    await expect(page.prefetch()).resolves.toBeUndefined();
  });
});
