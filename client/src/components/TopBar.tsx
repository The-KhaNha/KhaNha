import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { cn } from '../lib/cn';
import { useT } from '../lib/i18n';
import { Wordmark } from './Wordmark';
import { APP_TITLE } from '../config/app';

export type TopBarTone = 'default' | 'brand';

interface TopBarProps {
  /** Page title; omit to show the wordmark. */
  title?: string;
  /** Where the back arrow goes when the tab has no history to go back in; omit to hide the arrow. */
  backTo?: string;
  /** 'brand' paints the bar paprika so the Home hero field runs from the top of the viewport. */
  tone?: TopBarTone;
  right?: ReactNode;
  /** Max-width classes for the inner row; must match the page column (App passes it). */
  widthClass?: string;
}

export function TopBar({
  title,
  backTo,
  tone = 'default',
  right,
  widthClass = 'max-w-md md:max-w-lg',
}: TopBarProps) {
  const t = useT();
  const brand = tone === 'brand';
  const navigate = useNavigate();
  // History when this tab has some (the page the person came from, a deep link included), else the route's parent.
  const goBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else if (backTo) navigate(backTo);
  };
  return (
    <header
      className={cn(
        'sticky top-0 z-40',
        brand
          ? 'bg-brand-500 text-white'
          : 'border-b border-line/60 bg-bg/90 text-ink backdrop-blur-md',
      )}
    >
      {/* min-h, not h: at large text the title takes a second line instead of ending in "…". */}
      {/* Wraps at large text: back, title, language switch and profile no longer share one row, so the controls on the right drop under the title instead of widening the page. */}
      <div
        className={cn('mx-auto flex min-h-14 flex-wrap items-center gap-1 px-4 py-1', widthClass)}
      >
        {backTo && (
          <button
            type="button"
            onClick={goBack}
            aria-label={t('Back')}
            className={cn(
              '-ml-2 grid h-11 w-11 place-items-center rounded-full transition-[background-color,translate,scale] duration-150 active:scale-95',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
              brand ? 'hover:bg-white/15' : 'hover:bg-surface-2',
            )}
          >
            <ChevronLeft className="h-6 w-6" aria-hidden />
          </button>
        )}
        <div className="min-w-0 flex-1 basis-32">
          {title ? (
            <h1 className="line-clamp-2 text-lead leading-tight font-bold wrap-break-word">
              {t(title)}
            </h1>
          ) : (
            <Link
              to="/"
              className="inline-flex min-h-11 max-w-full items-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              aria-label={t('{app} home', { app: APP_TITLE })}
            >
              <Wordmark tone={brand ? 'inverse' : 'default'} />
            </Link>
          )}
        </div>
        {right && <div className="ml-auto flex items-center gap-2">{right}</div>}
      </div>
    </header>
  );
}
