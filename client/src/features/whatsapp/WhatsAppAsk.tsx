import { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { Button } from '../../components/Button';
import { ErrorState } from '../../components/ErrorState';
import { APP_TITLE } from '../../config/app';
import { cn } from '../../lib/cn';
import { errorText } from '../../lib/errorText';
import { leaveApp } from '../../lib/leaveApp';
import { useResource } from '../../lib/useResource';
import { fetchStoreByRef } from '../../services/stores';
import { createWhatsAppLink, linkWhatsAppFromOrder } from '../../services/whatsapp';
import { currentSessionEpoch, selectUser, useAuthStore } from '../auth/authStore';
import { useConfig } from '../config/useConfig';

interface WhatsAppAskProps {
  storeId: string;
  /** The store's live number, when the page already has the store (its menu); omitted, the store is read. */
  number?: string | null;
  /** The number is the shared KhaNha one (P16), when the page already has the store; omitted, the store is read. */
  shared?: boolean;
  /**
   * The order page's order (P7-B PR 26): one that came from the chat's "Review and pay" links that chat in one tap when
   * the account's proved phone is the chat's number; otherwise the tap opens the chat with a link code, as without it.
   */
  orderId?: string;
  className?: string;
}

/**
 * "Get updates on WhatsApp" (P7-B.3a), on the order page and a store's page: shown to a signed-in customer whose
 * updates are not on yet, only where the store's number is live and `notifications_whatsapp` is on. A tap asks for a
 * fresh link code and opens the café's chat with it typed in; sending it links the chat (the server never links a
 * number by itself). The text says who will write, as Meta's opt-in rules ask.
 */
export function WhatsAppAsk({ storeId, number, shared, orderId, className }: WhatsAppAskProps) {
  const user = useAuthStore(selectUser);
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const config = useConfig();
  const wanted =
    config.features.notifications_whatsapp === true && user !== null && !user.whatsapp?.updates;
  const store = useResource(() => fetchStoreByRef(storeId), {
    key: `store:${storeId}`,
    enabled: wanted && number === undefined,
  });
  const live = number === undefined ? (store.data?.whatsapp?.number ?? null) : number;
  // Who will write, as Meta's opt-in asks: a café on the shared number is written for from KhaNha's own number.
  const fromShared = shared ?? store.data?.whatsapp?.shared ?? false;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!wanted) return null;
  // An explicit `number={null}` means not on WhatsApp; only a store we had to read can fail to load.
  if (number === undefined && store.error && !live)
    return (
      <ErrorState
        compact
        unreachable={store.error.isUnreachable}
        title="WhatsApp updates didn't load"
        message={store.error.message}
        onRetry={store.reload}
        className={className}
      />
    );
  if (!live) return null;

  async function open() {
    setBusy(true);
    setError(null);
    try {
      const epoch = currentSessionEpoch();
      const answer = orderId ? await linkWhatsAppFromOrder(orderId) : null;
      if (answer?.linked) {
        // Updates are on: the fresh profile hides this ask. A failed read (same session) says so; another session's
        // answer is not this one's to show.
        const fresh = await refreshProfile(epoch);
        if (!fresh && epoch === currentSessionEpoch())
          setError("Updates are on, but this page didn't catch up. Tap again to refresh it.");
        setBusy(false);
        return;
      }
      const link = answer ? answer.link : await createWhatsAppLink(storeId);
      // Leaves the app for WhatsApp; the button stays busy until the page goes.
      leaveApp(link.url);
    } catch (err) {
      setError(errorText(err, "WhatsApp didn't open. Please try again."));
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="WhatsApp updates"
      className={cn(
        // Wraps: at 200% text the button drops below the words instead of off the screen.
        'flex flex-wrap items-center gap-3 rounded-card bg-brand-50 p-4 text-ink',
        className,
      )}
    >
      <MessageCircle className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
      <div className="min-w-0 flex-1 basis-40">
        <p className="text-body font-bold">Get updates on WhatsApp</p>
        <p className="text-caption text-muted">
          {APP_TITLE} will message you from{' '}
          {fromShared ? `${APP_TITLE}’s WhatsApp number` : 'this café’s number'} when your order is
          confirmed, ready or cancelled. Send STOP any time.
        </p>
        {error && (
          <p role="alert" className="text-caption font-semibold text-brand-700">
            {error}
          </p>
        )}
      </div>
      <Button wrap onClick={() => void open()} loading={busy}>
        Open WhatsApp
      </Button>
    </section>
  );
}
