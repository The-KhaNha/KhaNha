import { useId, useState } from 'react';
import { X } from 'lucide-react';
import { ErrorState } from '../../components/ErrorState';
import { IconButton } from '../../components/IconButton';
import { Sheet } from '../../components/Sheet';
import { Skeleton } from '../../components/Skeleton';
import { useT } from '../../lib/i18n';
import { usePrivatePhoto } from '../../lib/usePrivatePhoto';
import { fetchChatMedia } from '../../services/whatsapp';
import type { WhatsAppChatMessage } from '../../types/api';

/**
 * A customer's photo or sticker (P16 PR 06), drawn from bytes fetched with the session's token. PENDING waits (the
 * thread's poll brings READY); FAILED says it cannot be shown. A photo opens full size in a sheet; a sticker is small
 * and frameless, as WhatsApp shows it.
 */
export function ChatPhoto({
  storeId,
  chatId,
  message,
}: {
  storeId: string;
  chatId: string;
  message: Pick<WhatsAppChatMessage, 'id' | 'kind' | 'mediaStatus'>;
}) {
  const t = useT();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const sticker = message.kind === 'sticker';
  const name = sticker ? t('Sticker') : t('Photo');
  const { url, isLoading, error, retry } = usePrivatePhoto(
    `chat-media:${message.id}`,
    () => fetchChatMedia(storeId, chatId, message.id),
    message.mediaStatus === 'READY',
  );
  const box = sticker ? 'h-32 w-32' : 'aspect-4/3 w-60 max-w-full';

  if (message.mediaStatus === 'FAILED')
    return <span className="italic text-muted">{t('{kind}: not shown here', { kind: name })}</span>;
  if (error)
    return (
      <ErrorState
        compact
        title={t("The photo didn't load.")}
        message={error.message}
        onRetry={retry}
        unreachable={error.isUnreachable}
        code={error.code}
      />
    );
  if (message.mediaStatus === 'PENDING' || isLoading || !url)
    return (
      <div aria-busy aria-label={t('Loading the photo')} className={box}>
        <Skeleton className="h-full w-full rounded-control" />
      </div>
    );
  if (sticker) return <img src={url} alt={name} className={`${box} object-contain`} />;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('Open the photo')}
        className={`${box} block rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-bg`}
      >
        <img src={url} alt="" className="h-full w-full rounded-control bg-surface-2 object-cover" />
      </button>
      {open && (
        <Sheet labelledBy={titleId} onClose={() => setOpen(false)} className="max-h-[92dvh]">
          <div className="flex items-center justify-between gap-2">
            <h2 id={titleId} className="text-title font-extrabold">
              {name}
            </h2>
            <IconButton
              label={t('Close')}
              icon={<X className="h-5 w-5" />}
              onClick={() => setOpen(false)}
            />
          </div>
          <img
            src={url}
            alt={name}
            className="mt-3 max-h-[75dvh] w-full rounded-control bg-surface-2 object-contain"
          />
        </Sheet>
      )}
    </>
  );
}
