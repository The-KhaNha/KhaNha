import { MessageCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Pill } from '../../components/Pill';
import { Skeleton } from '../../components/Skeleton';
import { TimeText } from '../../components/TimeText';
import { cn } from '../../lib/cn';
import { initialOf } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { useNow } from '../../lib/useNow';
import type { WhatsAppChat } from '../../types/api';
import { WINDOW_TICK_MS, chatName, chatPreview, chatState, type ChatState } from './chatRules';
import type { useChatList, useChats } from './useChats';

/** Whether the staff can answer a chat: theirs, the bot's, or past WhatsApp's 24 hours. */
export function ChatStatePill({ state }: { state: ChatState }) {
  const t = useT();
  if (state === 'YOU') return <Pill tone="success">{t('With you')}</Pill>;
  if (state === 'CLOSED') return <Pill tone="warning">{t('Closed')}</Pill>;
  return <Pill tone="slate">{t('With the bot')}</Pill>;
}

interface ChatListProps {
  chats: ReturnType<typeof useChats>;
  /** `useChatList` of those chats, held by the page so a phone keeps its loaded pages while a thread is open. */
  list: ReturnType<typeof useChatList>;
  /** The chats page's address; a row opens `<base>/<chatId>`. */
  base: string;
  selectedId?: string;
  /** Two panes: switching chats replaces the history entry instead of stacking one per chat. */
  replace?: boolean;
}

/** Every chat of the café, the customer's latest first, a page at a time. Never a phone number. */
export function ChatList({ chats, list, base, selectedId, replace }: ChatListProps) {
  const t = useT();
  const now = useNow(WINDOW_TICK_MS).getTime();
  if (chats.isLoading)
    return (
      <div className="space-y-3 p-3" aria-busy aria-label={t('Loading chats')}>
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-16 rounded-tile" />
        ))}
      </div>
    );
  if (!chats.data)
    return (
      <ErrorState
        title={t("Chats didn't load")}
        message={chats.error?.message}
        onRetry={chats.reload}
        unreachable={chats.error?.isUnreachable}
      />
    );
  return (
    <div className="space-y-2 p-2">
      {/* A poll that failed after a load keeps the list; the notice says it may be stale and offers a retry. */}
      {chats.error && (
        <ErrorState
          compact
          title={t("Chats didn't refresh")}
          message={chats.error.message}
          onRetry={chats.reload}
          unreachable={chats.error.isUnreachable}
        />
      )}
      {list.chats.length === 0 ? (
        <EmptyState
          icon={MessageCircle}
          tone="neutral"
          title={t('No chats yet')}
          description={t('When a customer writes to the café on WhatsApp, their chat shows here.')}
        />
      ) : (
        <ul className="space-y-1" aria-label={t('Chats')}>
          {list.chats.map((chat) => (
            <li key={chat.id}>
              <ChatRow
                chat={chat}
                to={`${base}/${encodeURIComponent(chat.id)}`}
                selected={chat.id === selectedId}
                replace={replace}
                now={now}
              />
            </li>
          ))}
        </ul>
      )}
      {list.moreError && (
        <ErrorState
          compact
          title={t("Chats didn't load")}
          message={list.moreError.message}
          onRetry={list.loadMore}
          unreachable={list.moreError.unreachable}
        />
      )}
      {list.hasMore && !list.moreError && (
        <Button variant="secondary" fullWidth loading={list.loadingMore} onClick={list.loadMore}>
          {t('Load more')}
        </Button>
      )}
    </div>
  );
}

function ChatRow({
  chat,
  to,
  selected,
  replace,
  now,
}: {
  chat: WhatsAppChat;
  to: string;
  selected: boolean;
  replace?: boolean;
  now: number;
}) {
  const t = useT();
  const name = chatName(chat, t);
  return (
    <Link
      to={to}
      replace={replace}
      // One pane: the thread's "All chats" can then go back to this entry instead of adding a second list.
      state={replace ? undefined : { fromList: true }}
      aria-current={selected ? 'page' : undefined}
      className={cn(
        'flex min-h-11 items-center gap-3 rounded-tile border px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
        selected ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface hover:bg-surface-2',
      )}
    >
      <span
        aria-hidden
        className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface-2 font-bold text-muted"
      >
        {initialOf(name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="min-w-0 truncate font-semibold">{name}</span>
          <TimeText
            iso={chat.lastMessage?.at ?? chat.lastInboundAt}
            withDay
            className="text-caption text-muted"
          />
        </span>
        <span className="block truncate text-caption text-muted">{chatPreview(chat, t)}</span>
        <span className="mt-1 flex flex-wrap items-center gap-2">
          <ChatStatePill state={chatState(chat, now)} />
          {chat.orderToken && (
            <span className="text-caption text-muted">
              {t('Order {token}', { token: chat.orderToken })}
            </span>
          )}
        </span>
      </span>
    </Link>
  );
}
