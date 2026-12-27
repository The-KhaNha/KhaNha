import type { ReactNode } from 'react';
import { CircleAlert, RefreshCw, WifiOff } from 'lucide-react';
import { Button } from './Button';
import { cardClasses } from './Card';
import { useVersionStore } from '../features/version/versionStore';
import { cn } from '../lib/cn';
import { useT } from '../lib/i18n';
import { reloadPage } from '../lib/reloadPage';

interface ErrorStateProps {
  title: string;
  message?: string;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  /** Use the "offline" glyph when the server can't be reached. */
  unreachable?: boolean;
  /** Compact variant for inline use inside a page section. */
  compact?: boolean;
  /** Custom buttons rendered instead of the single retry button. */
  actions?: ReactNode;
  /** 1 when the failure is the whole page (a full-screen page has no TopBar title), so the page keeps its one <h1>. */
  headingLevel?: 1 | 2;
  /** The shown error's code: CLIENT_RELOAD_REQUIRED turns the retry into a Reload. */
  code?: string;
  className?: string;
}

/** Friendly failure block. Paprika tint + icon carries the meaning; no red text on cream. */
export function ErrorState({
  title,
  message,
  onRetry,
  retryLabel,
  retrying = false,
  unreachable = false,
  compact = false,
  actions,
  headingLevel = 2,
  code,
  className,
}: ErrorStateProps) {
  const t = useT();
  // This build is too old (426): retrying would only fail again, so the one useful action is loading the new build.
  const outdated = useVersionStore((s) => s.outdated);
  // This error is the sign-in code failing to load (CLIENT_RELOAD_REQUIRED): only a page reload can load it again. Other
  // errors on the same page (a public menu load) keep their own retry.
  const reloadRequired = code === 'CLIENT_RELOAD_REQUIRED';
  const mustReload = outdated || reloadRequired;
  const Icon = unreachable ? WifiOff : CircleAlert;
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  return (
    <div
      role="alert"
      data-testid="journey-error-state"
      className={cn(
        'flex flex-col items-center text-center animate-fade-up',
        compact ? cardClasses('px-5 py-8') : 'px-6 py-14',
        className,
      )}
    >
      <div
        className={cn(
          'grid place-items-center rounded-full bg-brand-50 text-brand-600 animate-scale-in',
          compact ? 'h-14 w-14' : 'h-20 w-20',
        )}
      >
        <Icon className={compact ? 'h-6 w-6' : 'h-9 w-9'} strokeWidth={1.75} aria-hidden />
      </div>
      <Heading className={cn('mt-5 font-extrabold', compact ? 'text-lg' : 'text-xl')}>
        {title}
      </Heading>
      <p className="mt-2 max-w-xs text-body leading-relaxed text-muted">
        {message ? t(message) : t('Something went wrong.')}
      </p>
      {actions && (
        <div className="mt-6 flex w-full max-w-xs flex-col items-stretch gap-2">{actions}</div>
      )}
      {!actions && (mustReload || onRetry) && (
        <Button
          variant="secondary"
          className="mt-6 min-w-[min(10rem,100%)]"
          onClick={mustReload ? reloadPage : onRetry}
          loading={!mustReload && retrying}
          iconLeft={<RefreshCw className="h-4 w-4" aria-hidden />}
        >
          {outdated ? t('Refresh') : reloadRequired ? t('Reload') : (retryLabel ?? t('Try Again'))}
        </Button>
      )}
    </div>
  );
}
