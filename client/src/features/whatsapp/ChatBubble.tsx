import { TimeText } from '../../components/TimeText';
import { cn } from '../../lib/cn';
import { useT } from '../../lib/i18n';
import type { WhatsAppChatMessage } from '../../types/api';
import { ChatPhoto } from './ChatPhoto';
import { captionOf, isEmojiOnly, otherLabel } from './chatRules';

/** One message: the customer's on the left, the café's on the right, the bot's muted and labelled. Text, never HTML. */
export function ChatBubble({
  message,
  storeId,
  chatId,
}: {
  message: WhatsAppChatMessage;
  storeId: string;
  chatId: string;
}) {
  const t = useT();
  const { direction, fromBot, kind, body } = message;
  const picture = kind === 'image' || kind === 'sticker';
  const caption = picture ? captionOf(message) : null;
  const large = kind === 'text' && isEmojiOnly(body);
  return (
    <div
      className={cn(
        'w-fit max-w-[85%] whitespace-pre-wrap wrap-anywhere text-body',
        direction === 'OUT' && 'ml-auto',
        !large && 'rounded-tile px-3 py-2',
        // On the thread's surface-2: the customer's white, the café's in its brand, the bot's outlined and muted, so the
        // three read apart at a glance.
        !large &&
          (fromBot
            ? 'border border-dashed border-line bg-surface text-muted'
            : direction === 'OUT'
              ? 'bg-brand-100'
              : 'bg-surface shadow-hairline'),
      )}
    >
      {fromBot && <span className="block text-caption font-semibold">{t('Bot')}</span>}
      {picture ? (
        <>
          <ChatPhoto storeId={storeId} chatId={chatId} message={message} />
          {caption && <span className="mt-1 block">{caption}</span>}
        </>
      ) : kind === 'other' ? (
        <span className="italic">{otherLabel(body, t)}</span>
      ) : (
        <span className={cn(large && 'text-title')}>{body}</span>
      )}
      <TimeText iso={message.createdAt} className="mt-1 block text-caption text-muted" />
      {message.pending && (
        <span className="block text-caption text-muted">{t('Not confirmed')}</span>
      )}
    </div>
  );
}
