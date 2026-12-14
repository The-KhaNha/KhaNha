import { Component, Suspense, type ReactNode } from 'react';
import { logger } from '../lib/logger';
import { CHUNK_FAILURE, reportError } from '../lib/errorReporter';
import { useT } from '../lib/i18n';
import {
  isLeavingPage,
  mayAutoReload,
  RECOVERY_DELAY_MS,
  reloadPage,
  reloadToRecover,
} from '../lib/reloadPage';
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

/** What a failed boundary shows. A function, not part of the class, so it can read the language (a staff screen on a flaky connection is where this appears). */
function Failure({
  scope,
  chunk,
  onDismiss,
}: {
  scope: PageBoundaryProps['scope'];
  chunk: boolean;
  onDismiss: PageBoundaryProps['onDismiss'];
}) {
  const t = useT();
  if (scope === 'sheet')
    return (
      <div
        role="alert"
        className="fixed inset-x-0 bottom-0 z-50 flex flex-wrap items-center justify-center gap-3 border-t border-line bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
      >
        <p className="text-sm font-semibold">
          {chunk ? t("This didn't load. Check your connection.") : t('Something went wrong.')}
        </p>
        <Button variant="secondary" onClick={reloadPage}>
          {chunk ? t('Try Again') : t('Reload')}
        </Button>
        {onDismiss && (
          <Button variant="ghost" onClick={onDismiss}>
            {t('Close')}
          </Button>
        )}
      </div>
    );
  return (
    <ErrorState
      unreachable={chunk}
      className={scope === 'app' ? 'mx-auto mt-8 max-w-md' : 'mt-8'}
      title={chunk ? t("This page didn't load") : t('Something went wrong')}
      message={
        chunk
          ? t("We couldn't reach the server. Check your connection and try again.")
          : t('Please reload the page and try again.')
      }
      retryLabel={chunk ? t('Try Again') : t('Reload')}
      onRetry={reloadPage}
    />
  );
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
  /**
   * A page's chunk failed and the app reloads once by itself (lib/reloadPage.ts): a network switch cut the download,
   * and Chromium keeps the failed import for the page's life. Decided once per failure; undefined until then.
   */
  private recovering: boolean | undefined;
  private recoveryTimer: number | undefined;
  // Its own listener, not reloadPage itself: two failed pages adding the same function share one listener, and the
  // first to unmount would take it from the other. A reload would replace a navigation the person has started; the
  // listener waits again for a "Leave site?" prompt answered with Stay, where the page stays.
  private readonly onOnline = () => {
    if (isLeavingPage()) this.waitForOnline();
    else reloadPage();
  };

  /** A page, not a sheet over a live page (closing it keeps the page) nor the app shell. */
  private get isPage() {
    return (this.props.scope ?? 'page') === 'page';
  }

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
      if (!this.isPage) return;
      if (!this.recovering) {
        this.waitForOnline();
        return;
      }
      // A wait first (RECOVERY_DELAY_MS): a page being left is gone before it ends, so it never drags the person back.
      this.recoveryTimer = window.setTimeout(() => {
        if (reloadToRecover()) return;
        this.recovering = false;
        this.forceUpdate();
        this.waitForOnline();
      }, RECOVERY_DELAY_MS);
      return;
    }
    // The scope only: the message and stack may carry user data, and reportError scrubs them on its own path.
    logger.error('Page render failed', { scope: this.props.scope ?? 'page' });
    clearPersistedCache();
    reportError(error, 'render');
  }

  // Offline, or it already reloaded once in the window: the message shows, and the connection coming back reloads.
  private waitForOnline() {
    window.addEventListener('online', this.onOnline, { once: true });
  }

  componentWillUnmount() {
    window.clearTimeout(this.recoveryTimer);
    window.removeEventListener('online', this.onOnline);
  }

  render() {
    if (this.state.failed) {
      if (this.props.silent) return null;
      if (this.state.chunk && this.isPage) {
        this.recovering ??= mayAutoReload();
        // While it reloads: the loading frame, not an error that is about to go away.
        if (this.recovering) return <PageSkeleton />;
      }
      return (
        <Failure
          scope={this.props.scope}
          chunk={this.state.chunk}
          onDismiss={this.props.onDismiss}
        />
      );
    }
    if (!this.isPage) return this.props.children;
    return <Suspense fallback={<PageSkeleton />}>{this.props.children}</Suspense>;
  }
}

/**
 * A page's loading frame: while its chunk downloads, and while a failed one reloads. Padding, not a margin: on a
 * full-screen route nothing sits above it, and its margin would collapse through <body>, moving the whole page 16px
 * down and back while the chunk loads.
 */
function PageSkeleton() {
  return (
    <div className="pt-4">
      <Skeleton className="h-48 w-full rounded-tile" />
    </div>
  );
}
