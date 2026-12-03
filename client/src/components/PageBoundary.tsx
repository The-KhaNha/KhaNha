import { Component, Suspense, type ReactNode } from 'react';
import { logger } from '../lib/logger';
import { CHUNK_FAILURE, reportError } from '../lib/errorReporter';
import { reloadPage } from '../lib/reloadPage';
import { clearPersistedCache } from '../lib/useResource';
import { Button } from './Button';
import { ErrorState } from './ErrorState';
import { Skeleton } from './Skeleton';

interface PageBoundaryProps {
  children: ReactNode;
  /** `sheet`: a lazy panel over a live page; a failure shows a compact bar and leaves the page under it as it was. */
  scope?: 'page' | 'app' | 'sheet';
  /** `sheet` scope: adds a Close button to the failure bar, so the bar can be put away without a reload. */
  onDismiss?: () => void;
  /** Renders nothing on failure (still logged and reported): for a boundary around a component that renders nothing. */
  silent?: boolean;
}

/**
 * Wraps the routes so a code-split page can load on a slow connection: a skeleton while its chunk downloads, and if
 * the download fails, the unreachable state with a reload. Render bugs are reported separately. App scope catches
 * shell crashes and leaves suspense to the page so it never replaces the shell with a page skeleton.
 */
export class PageBoundary extends Component<
  PageBoundaryProps,
  { failed: boolean; chunk: boolean }
> {
  state = { failed: false, chunk: false };

  static getDerivedStateFromError(error: unknown) {
    const chunk = error instanceof Error && CHUNK_FAILURE.test(error.message.slice(0, 8000));
    return { failed: true, chunk };
  }

  // Once per failed navigation, so a burst after a deploy (old chunk names gone) shows up. A render crash may come
  // from a malformed response that useResource persisted: drop the cache so Reload starts clean. A chunk failure is
  // the network, and the cache is what still renders offline, so it stays.
  componentDidCatch(error: unknown) {
    if (this.state.chunk) {
      logger.error('Page chunk failed to load', { scope: this.props.scope ?? 'page' });
      return;
    }
    // The scope only: the message and stack may carry user data, and reportError scrubs them on its own path.
    logger.error('Page render failed', { scope: this.props.scope ?? 'page' });
    clearPersistedCache();
    reportError(error, 'render');
  }

  render() {
    if (this.state.failed) {
      if (this.props.silent) return null;
      if (this.props.scope === 'sheet')
        return (
          <div
            role="alert"
            className="fixed inset-x-0 bottom-0 z-50 flex flex-wrap items-center justify-center gap-3 border-t border-line bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
          >
            <p className="text-sm font-semibold">
              {this.state.chunk
                ? "This didn't load. Check your connection."
                : 'Something went wrong.'}
            </p>
            <Button variant="secondary" onClick={reloadPage}>
              {this.state.chunk ? 'Try Again' : 'Reload'}
            </Button>
            {this.props.onDismiss && (
              <Button variant="ghost" onClick={this.props.onDismiss}>
                Close
              </Button>
            )}
          </div>
        );
      return (
        <ErrorState
          unreachable={this.state.chunk}
          className={this.props.scope === 'app' ? 'mx-auto mt-8 max-w-md' : 'mt-8'}
          title={this.state.chunk ? "This page didn't load" : 'Something went wrong'}
          message={
            this.state.chunk
              ? "We couldn't reach the server. Check your connection and try again."
              : 'Please reload the page and try again.'
          }
          retryLabel={this.state.chunk ? 'Try Again' : 'Reload'}
          onRetry={reloadPage}
        />
      );
    }
    if (this.props.scope === 'app' || this.props.scope === 'sheet') return this.props.children;
    // Padding, not a margin: on a full-screen route nothing sits above the fallback, and its margin would collapse
    // through <body>, moving the whole page 16px down and back while the chunk loads.
    return (
      <Suspense
        fallback={
          <div className="pt-4">
            <Skeleton className="h-48 w-full rounded-tile" />
          </div>
        }
      >
        {this.props.children}
      </Suspense>
    );
  }
}
