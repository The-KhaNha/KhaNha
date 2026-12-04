import { useState } from 'react';
import { Bell, X } from 'lucide-react';
import { Button } from '../../components/Button';
import { IconButton } from '../../components/IconButton';
import { cn } from '../../lib/cn';
import { tr, useT } from '../../lib/i18n';
import { isDismissed, rememberDismissed, shouldAsk } from './notificationRules';
import { usePush } from './usePush';

const COPY = {
  customer: { title: tr("Get a ping when it's ready?"), action: tr('Turn on') },
  staff: { title: tr('Alert me to new orders'), action: tr('Turn on') },
} as const;

interface PushAskProps {
  /** customer: the order page. staff: the board's header, a tighter row. */
  variant?: 'customer' | 'staff';
  className?: string;
  /** The board's store-aware `notifications_push`; absent, the site-wide flag decides. */
  enabled?: boolean;
}

/**
 * The one ask for notification permission: a card the user taps, never a prompt on load. Shows only while push can be
 * used on this device and the user has neither accepted, refused nor dismissed it (shouldAsk). "Not now" is
 * remembered per device. On iOS outside the home screen it explains how to add the app instead.
 */
export function PushAsk({ variant = 'customer', className, enabled }: PushAskProps) {
  const t = useT();
  const push = usePush(enabled);
  const [dismissed, setDismissed] = useState(isDismissed);
  if (!push.checked || !shouldAsk({ ...push, dismissed })) return null;

  const copy = COPY[variant];
  return (
    <section
      aria-label={t('Notifications')}
      className={cn(
        // Wraps: at 200% text the button and Not now drop below the title instead of off the screen.
        'flex flex-wrap items-center gap-3 rounded-card bg-brand-50 text-ink',
        variant === 'staff' ? 'px-3 py-1' : 'p-4',
        className,
      )}
    >
      <Bell className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
      <div className="min-w-0 flex-1 basis-32">
        <p className="text-body font-bold">{t(copy.title)}</p>
        {push.homeScreenFirst && (
          <p className="text-caption text-muted">
            {t('Add this app to your home screen first: tap Share, then Add to Home Screen.')}
          </p>
        )}
        {push.error && (
          <p role="alert" className="text-caption font-semibold text-brand-700">
            {t(push.error)}
          </p>
        )}
      </div>
      {!push.homeScreenFirst && (
        <Button onClick={() => void push.subscribe()} loading={push.busy}>
          {push.error ? t('Try again') : t(copy.action)}
        </Button>
      )}
      <IconButton
        label={t('Not now')}
        icon={<X className="h-4 w-4" aria-hidden />}
        onClick={() => {
          rememberDismissed();
          setDismissed(true);
        }}
      />
    </section>
  );
}
