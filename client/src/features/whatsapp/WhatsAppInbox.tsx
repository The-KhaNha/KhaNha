import { ArrowLeft, MessageCircle } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Textarea } from '../../components/Input';
import { Skeleton } from '../../components/Skeleton';
import { TimeText } from '../../components/TimeText';
import { cn } from '../../lib/cn';
import { errorText } from '../../lib/errorText';
import { tr, useT } from '../../lib/i18n';
import { useNow } from '../../lib/useNow';
import { randomUuid } from '../../lib/uuid';
import { ApiError } from '../../services/api';
import { releaseChat, sendChatReply } from '../../services/whatsapp';
import type { WhatsAppChat } from '../../types/api';
import { useChatThread, type useChats } from './useChats';

/** How often the 24-hour window is looked at again: a minute late is fine, the server refuses a late reply anyway. */
const WINDOW_TICK_MS = 60 * 1000;
/** WhatsApp allows 4096 characters in one text (the server's INBOUND_TEXT_MAX). */
const REPLY_MAX = 4096;

const chatName = (chat: WhatsAppChat, t: ReturnType<typeof useT>) =>
  chat.customerName ?? t('WhatsApp customer');
const windowClosed = (chat: WhatsAppChat, now: number) => Date.parse(chat.windowClosesAt) <= now;

/** A message kind the history shows as a label (its body is the WhatsApp type), in the staff's language. */
function otherLabel(type: string, t: ReturnType<typeof useT>): string {
  switch (type) {
    case 'image':
      return t('Photo');
    case 'sticker':
      return t('Sticker');
    case 'audio':
      return t('Voice message');
    case 'video':
      return t('Video');
    case 'document':
      return t('Document');
    case 'location':
      return t('Location');
    case 'contacts':
      return t('Contact card');
    default:
      return t('Message');
  }
}

/**
 * The board's WhatsApp tab (P7-B.3b): every chat of the café since P16 (the bot's marked "With the bot"), one thread
 * at a time, a reply box that says when WhatsApp's 24 hours have closed, and "Hand back to the bot". Customers' words
 * render as text, never HTML. A lazy chunk: the board loads it only when the tab is opened.
 */
export default function WhatsAppInbox({
  storeId,
  chats,
}: {
  storeId: string;
  chats: ReturnType<typeof useChats>;
}) {
  const t = useT();
  // The chat as opened: when it leaves the list (handed back, timed out, the inbox switched off), its thread stays,
  // saying so, with the draft still there, until "All chats" closes it.
  const [opened, setOpened] = useState<WhatsAppChat | null>(null);
  const now = useNow(WINDOW_TICK_MS).getTime();
  const live = opened && chats.data?.chats.find((c) => c.id === opened.id);
  if (opened)
    return (
      <Thread
        storeId={storeId}
        chat={live ?? opened}
        inbox={chats.data?.inbox !== false}
        onBack={() => setOpened(null)}
        onReleased={() => {
          setOpened(null);
          chats.reload();
        }}
      />
    );
  if (chats.isLoading)
    return (
      <div className="space-y-3" aria-busy aria-label={t('Loading chats')}>
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-16 rounded-card" />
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
  // A poll that failed after a load keeps the list; the notice says it may be stale and offers a retry.
  const stale = chats.error && (
    <ErrorState
      compact
      title={t("Chats didn't refresh")}
      message={chats.error.message}
      onRetry={chats.reload}
      unreachable={chats.error.isUnreachable}
    />
  );
  if (chats.data.chats.length === 0)
    return (
      <div className="space-y-3">
        {stale}
        <EmptyState
          icon={MessageCircle}
          tone="neutral"
          title={t('No chats yet')}
          description={t('When a customer writes to the café on WhatsApp, their chat shows here.')}
        />
      </div>
    );
  return (
    <div className="space-y-3">
      {stale}
      <ul className="space-y-3" aria-label={t('Chats')}>
        {chats.data.chats.map((chat) => (
          <li key={chat.id}>
            <button
              type="button"
              onClick={() => setOpened(chat)}
              className="flex min-h-11 w-full items-center gap-3 rounded-card border border-line bg-surface px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{chatName(chat, t)}</span>
                <span className="block text-caption text-muted">
                  <TimeText iso={chat.lastInboundAt} withDay />
                  {chat.orderToken && ` · ${t('Order {token}', { token: chat.orderToken })}`}
                </span>
              </span>
              {chat.mode === 'BOT' ? (
                <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-caption text-muted">
                  {t('With the bot')}
                </span>
              ) : (
                windowClosed(chat, now) && (
                  <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-caption text-muted">
                    {t('Closed')}
                  </span>
                )
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Thread({
  storeId,
  chat,
  inbox,
  onBack,
  onReleased,
}: {
  storeId: string;
  chat: WhatsAppChat;
  /** The store's inbox setting: off means nothing can be sent or handed back. */
  inbox: boolean;
  onBack: () => void;
  onReleased: () => void;
}) {
  const t = useT();
  const thread = useChatThread(storeId, chat.id);
  const now = useNow(WINDOW_TICK_MS).getTime();
  const [draft, setDraft] = useState('');
  // The handover the draft was written under: a poll that brings a newer one does not carry the draft over to it. After
  // a 409 CHAT_HANDED_OVER_AGAIN it is cleared, so sending again is the member's choice for the new one.
  const draftHandover = useRef<string | null | undefined>(undefined);
  // The key of the draft being sent: kept across a retry of the same text, so a reply whose answer was lost is never
  // sent twice; a new text is a new reply.
  const sending = useRef<{ body: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The thread's own copy is the newer one; the list's stands in until it loads.
  const current = thread.data?.chat ?? chat;
  const closed = windowClosed(current, now);
  // Released is the thread's own mode (or the inbox switched off), never absence from the list's 100 latest chats.
  const gone = !inbox || current.mode !== 'STAFF';

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      // Handed over again since this thread was read: show the customer's new messages before anything else is sent.
      if (err instanceof ApiError && err.code === 'CHAT_HANDED_OVER_AGAIN') {
        draftHandover.current = undefined;
        thread.reload();
      }
      setError(errorText(err, tr('Something went wrong.')));
    } finally {
      setBusy(false);
    }
  }

  function send(event: FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || busy || closed || gone) return;
    void act(async () => {
      if (sending.current?.body !== body) sending.current = { body, key: randomUuid() };
      // Bound before the request, so a failed send keeps it: only the 409 lets the next send adopt a newer handover.
      if (draftHandover.current === undefined) draftHandover.current = current.handedOverAt;
      const message = await sendChatReply(
        storeId,
        chat.id,
        body,
        sending.current.key,
        draftHandover.current,
      ).catch((err: unknown) => {
        // Meta never answered that send: the thread shows it "not confirmed", and sending again is the member's call.
        if (err instanceof ApiError && err.code === 'REPLY_UNCONFIRMED') {
          sending.current = null;
          thread.reload();
        }
        throw err;
      });
      sending.current = null;
      draftHandover.current = undefined;
      setDraft('');
      // A poll may already hold the reply: the same id twice would be a duplicate React key.
      thread.mutate((previous) => ({
        ...previous,
        // The poll's copy may still say pending: the answer's confirmation wins, and a confirmed one never reverts.
        messages: previous.messages.some((m) => m.id === message.id)
          ? previous.messages.map((m) =>
              m.id === message.id ? { ...m, pending: m.pending && message.pending } : m,
            )
          : [...previous.messages, message],
      }));
    });
  }

  return (
    <Card as="section" padding="md" aria-label={chatName(current, t)}>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> {t('All chats')}
        </Button>
        <h2 className="min-w-0 flex-1 truncate font-bold">{chatName(current, t)}</h2>
        <Button
          variant="secondary"
          disabled={busy || gone}
          onClick={() =>
            void act(async () => {
              await releaseChat(storeId, chat.id, current.handedOverAt);
              onReleased();
            })
          }
        >
          {t('Hand back to the bot')}
        </Button>
      </div>
      {current.orderToken && (
        <p className="mt-1 text-caption text-muted">
          {t('About order {token}', { token: current.orderToken })}
        </p>
      )}
      <div className="mt-4 space-y-2" aria-live="polite">
        {thread.isLoading ? (
          <div aria-busy aria-label={t('Loading messages')}>
            <Skeleton className="h-24" />
          </div>
        ) : !thread.data ? (
          <ErrorState
            compact
            title={t("Messages didn't load")}
            message={thread.error?.message}
            onRetry={thread.reload}
            unreachable={thread.error?.isUnreachable}
          />
        ) : (
          <>
            {thread.error && (
              <ErrorState
                compact
                title={t("Messages didn't refresh")}
                message={thread.error.message}
                onRetry={thread.reload}
                unreachable={thread.error.isUnreachable}
              />
            )}
            {thread.data.messages.map((m) => (
              <div
                key={m.id}
                className={cn(
                  'max-w-[85%] whitespace-pre-wrap break-words rounded-card px-3 py-2 text-body',
                  m.direction === 'IN'
                    ? 'bg-surface-2'
                    : m.fromBot
                      ? 'ml-auto bg-surface-2 text-muted'
                      : 'ml-auto bg-brand-50',
                )}
              >
                {m.fromBot && <span className="block text-caption font-semibold">{t('Bot')}</span>}
                {m.kind === 'other' ? (
                  <span className="italic">{otherLabel(m.body, t)}</span>
                ) : (
                  m.body
                )}
                <TimeText iso={m.createdAt} className="mt-1 block text-caption text-muted" />
                {m.pending && (
                  <span className="block text-caption text-muted">{t('Not confirmed')}</span>
                )}
              </div>
            ))}
          </>
        )}
      </div>
      <form onSubmit={send} className="mt-4 space-y-2" noValidate>
        {gone ? (
          <p role="status" className="text-caption font-semibold text-gold-700">
            {inbox && !current.handedOverAt
              ? t('The customer is with the bot. You can reply once they tap Message the café.')
              : t('This chat went back to the bot.')}
          </p>
        ) : (
          closed && (
            <p role="status" className="text-caption font-semibold text-gold-700">
              {t(
                'More than 24 hours since this customer wrote: WhatsApp will not deliver a reply until they write again.',
              )}
            </p>
          )
        )}
        <Textarea
          label={t('Reply')}
          value={draft}
          maxLength={REPLY_MAX}
          disabled={busy || (closed && !gone)}
          readOnly={gone}
          onChange={(e) => {
            if (draft === '') draftHandover.current = current.handedOverAt;
            setDraft(e.target.value);
          }}
        />
        {error && (
          <p role="alert" className="text-caption font-semibold text-brand-700">
            {t(error)}
          </p>
        )}
        <Button type="submit" loading={busy} disabled={closed || gone || draft.trim() === ''}>
          {t('Send')}
        </Button>
      </form>
    </Card>
  );
}
