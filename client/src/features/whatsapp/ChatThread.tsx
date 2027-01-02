import { ArrowDown, ArrowLeft, Bot, Clock } from 'lucide-react';
import { Fragment, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Button, ButtonLink } from '../../components/Button';
import { ErrorState } from '../../components/ErrorState';
import { Textarea } from '../../components/Input';
import { Skeleton } from '../../components/Skeleton';
import { errorText } from '../../lib/errorText';
import { formatDayLabel } from '../../lib/format';
import { tr, useT } from '../../lib/i18n';
import { useNow } from '../../lib/useNow';
import { randomUuid } from '../../lib/uuid';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../../services/api';
import { releaseChat, sendChatReply } from '../../services/whatsapp';
import type { WhatsAppChat } from '../../types/api';
import { usePhotoUpload } from '../manage/usePhotoUpload';
import { ChatBubble } from './ChatBubble';
import { ChatPhotoPicker } from './ChatPhotoPicker';
import { ChatStatePill } from './ChatList';
import { WINDOW_TICK_MS, chatName, chatState, windowClosed } from './chatRules';
import { useThreadMessages } from './useChats';

/** WhatsApp allows 4096 characters in one text (the server's INBOUND_TEXT_MAX). */
const REPLY_MAX = 4096;
/** Meta's longest caption on a photo (the server's PHOTO_CAPTION_MAX). */
const PHOTO_CAPTION_MAX = 1024;
/** This close to the end (px) counts as reading the newest messages. */
const BOTTOM_SLACK = 80;

interface ChatThreadProps {
  storeId: string;
  chatId: string;
  /** The list's copy, shown until the thread loads. */
  chat?: WhatsAppChat;
  /** The store's inbox setting: off means nothing can be sent or handed back. */
  inbox: boolean;
  /** One pane (a phone): where "All chats" goes back to. */
  backTo?: string;
  /** A reply went out: the list's preview of this chat is stale. */
  onReplied: () => void;
  onReleased: () => void;
}

/**
 * One chat: its history with day separators, and a reply box that is off, under a notice saying why, whenever the chat
 * cannot be answered (P16, D9). Mount with `key={chatId}`: a draft never moves to another customer.
 */
export function ChatThread({
  storeId,
  chatId,
  chat,
  inbox,
  backTo,
  onReplied,
  onReleased,
}: ChatThreadProps) {
  const t = useT();
  const scroller = useRef<HTMLDivElement>(null);
  // The height before older messages were added above, so the reader stays on the message they were on.
  const heightBefore = useRef<number | null>(null);
  const { thread, messages, ...earlier } = useThreadMessages(storeId, chatId, () => {
    heightBefore.current = scroller.current?.scrollHeight ?? null;
  });
  const now = useNow(WINDOW_TICK_MS);
  const navigate = useNavigate();
  const fromList = (useLocation().state as { fromList?: boolean } | null)?.fromList === true;
  // The newest message's time at the first load: only what is newer is announced, never a page loaded with it or above.
  const [since, setSince] = useState<string>();
  // (`useKept` takes a page in during render, so the first pass still has none.)
  if (since === undefined && thread.data && (messages.length || !thread.data.messages.length))
    setSince(messages.at(-1)?.createdAt ?? '');
  const [draft, setDraft] = useState('');
  // The handover the draft was written under: a poll that brings a newer one does not carry the draft over to it. After
  // a 409 CHAT_HANDED_OVER_AGAIN it is cleared, so sending again is the member's choice for the new one.
  const draftHandover = useRef<string | null | undefined>(undefined);
  // The key of the draft being sent: kept across a retry of the same text, so a reply whose answer was lost is never
  // sent twice; a new text is a new reply.
  const sending = useRef<{ body: string; photo: string | null; key: string } | null>(null);
  // A photo to send with the reply (P16 PR 07): uploaded and re-encoded first, then sent with the words as its caption.
  const photo = usePhotoUpload(storeId, undefined, chatId);
  const photoId = photo.status === 'ready' ? photo.uploadId : null;
  // Anything but no photo or a ready one holds Send: a failed photo is retried or removed, never silently dropped.
  const photoBusy = photo.status !== 'idle' && photo.status !== 'ready';
  // Words typed before the photo was chosen may be longer than a caption can be.
  const captionTooLong = photo.status !== 'idle' && draft.trim().length > PHOTO_CAPTION_MAX;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The newest message stays in view unless the reader scrolled up; then a chip says there is more.
  const firstId = messages[0]?.id;
  const lastId = messages.at(-1)?.id;
  const [atBottom, setAtBottom] = useState(true);
  // By time, not id: a refused reply that leaves makes an older message the last one, and nothing arrived.
  const lastAt = messages.at(-1)?.createdAt ?? '';
  const [seenAt, setSeenAt] = useState(lastAt);
  if (atBottom && seenAt !== lastAt) setSeenAt(lastAt);
  const unseen = !atBottom && lastAt > seenAt;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom) el.scrollTop = el.scrollHeight;
  }, [lastId, atBottom]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && heightBefore.current !== null) el.scrollTop += el.scrollHeight - heightBefore.current;
    heightBefore.current = null;
  }, [firstId]);

  // The thread's own copy is the newer one; the list's stands in until it loads.
  const current = thread.data?.chat ?? chat;
  const closed = current !== undefined && windowClosed(current, now.getTime());
  // Released is the thread's own mode (or the inbox switched off), never absence from the list.
  const gone = !inbox || (current !== undefined && current.mode !== 'STAFF');
  const withBot = gone && inbox && !current?.handedOverAt;
  const notice = withBot
    ? t('The customer is with the bot. You can reply once they tap Message the café.')
    : gone
      ? t('This chat went back to the bot.')
      : closed
        ? t(
            'More than 24 hours since this customer wrote: WhatsApp will not deliver a reply until they write again.',
          )
        : null;
  const NoticeIcon = gone ? Bot : Clock;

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
    if ((!body && !photoId) || photoBusy || captionTooLong || busy || !current || notice !== null)
      return;
    void act(async () => {
      if (sending.current?.body !== body || sending.current.photo !== photoId)
        sending.current = { body, photo: photoId, key: randomUuid() };
      // Bound before the request, so a failed send keeps it: only the 409 lets the next send adopt a newer handover.
      if (draftHandover.current === undefined) draftHandover.current = current.handedOverAt;
      const message = await sendChatReply(
        storeId,
        chatId,
        body,
        sending.current.key,
        draftHandover.current,
        ...(photoId ? [photoId] : []),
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
      photo.cancel();
      setAtBottom(true);
      onReplied();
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

  const rows = messages.map((m, i) => {
    const day = formatDayLabel(m.createdAt, now, t);
    const before = messages[i - 1];
    return {
      arrived: since !== undefined && m.createdAt > since,
      node: (
        <Fragment key={m.id}>
          {(!before || formatDayLabel(before.createdAt, now, t) !== day) && (
            <p className="text-center text-caption font-semibold text-muted">{day}</p>
          )}
          <ChatBubble message={m} storeId={storeId} chatId={chatId} />
        </Fragment>
      ),
    };
  });

  const name = current ? chatName(current, t) : t('WhatsApp customer');
  return (
    // Scrolls as a whole only when the header and composer leave no room (a phone on its side, very large text).
    <section aria-label={name} className="flex h-full min-h-0 flex-col overflow-y-auto">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2">
        {backTo && (
          <ButtonLink
            variant="ghost"
            to={backTo}
            replace
            onClick={(e) => {
              if (!fromList) return;
              e.preventDefault();
              void navigate(-1);
            }}
            iconLeft={<ArrowLeft className="h-4 w-4" aria-hidden />}
          >
            {t('All chats')}
          </ButtonLink>
        )}
        <div className="min-w-0 flex-1 basis-32">
          <h2 className="truncate font-bold">{name}</h2>
          {current && (
            <p className="flex flex-wrap items-center gap-2 text-caption text-muted">
              <ChatStatePill state={chatState(current, now.getTime())} />
              {current.orderToken && t('About order {token}', { token: current.orderToken })}
            </p>
          )}
        </div>
        {current?.mode === 'STAFF' && (
          <Button
            variant="secondary"
            wrap
            disabled={busy || gone}
            onClick={() =>
              void act(async () => {
                await releaseChat(storeId, chatId, current.handedOverAt);
                onReleased();
              })
            }
          >
            {t('Hand back to the bot')}
          </Button>
        )}
      </div>
      <div className="relative flex min-h-32 flex-1 flex-col">
        <div
          ref={scroller}
          data-testid="chat-messages"
          onScroll={(e) => {
            const el = e.currentTarget;
            setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_SLACK);
          }}
          className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-surface-2 p-3 [overflow-anchor:none]"
        >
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
              {earlier.earlierError && (
                <ErrorState
                  compact
                  title={t("Messages didn't load")}
                  message={earlier.earlierError.message}
                  onRetry={earlier.loadEarlier}
                  unreachable={earlier.earlierError.unreachable}
                />
              )}
              {earlier.hasEarlier && !earlier.earlierError && (
                <Button
                  variant="ghost"
                  fullWidth
                  loading={earlier.loadingEarlier}
                  onClick={earlier.loadEarlier}
                >
                  {t('Load earlier')}
                </Button>
              )}
              {rows.filter((r) => !r.arrived).map((r) => r.node)}
              {/* A log announces what is added to it, so the history stays outside. */}
              <div role="log" className="space-y-2">
                {rows.filter((r) => r.arrived).map((r) => r.node)}
              </div>
            </>
          )}
        </div>
        {unseen && (
          <Button
            variant="secondary"
            className="absolute bottom-2 left-1/2 -translate-x-1/2"
            iconLeft={<ArrowDown className="h-4 w-4" aria-hidden />}
            onClick={() => setAtBottom(true)}
          >
            {t('New messages')}
          </Button>
        )}
      </div>
      <form
        onSubmit={send}
        noValidate
        className="space-y-2 border-t border-line bg-surface p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
      >
        {notice && (
          <p
            role="status"
            className="flex items-center gap-3 rounded-tile bg-gold-50 p-4 text-body font-semibold text-gold-700"
          >
            <NoticeIcon className="h-6 w-6 shrink-0" aria-hidden />
            {notice}
          </p>
        )}
        <ChatPhotoPicker
          photo={{
            ...photo,
            // A photo starts a draft as typing does: it belongs to the handover the member is reading.
            upload: (file: File) => {
              if (draft === '' && draftHandover.current === undefined)
                draftHandover.current = current?.handedOverAt;
              return photo.upload(file);
            },
          }}
          disabled={busy || notice !== null}
        />
        <Textarea
          label={photo.status === 'idle' ? t('Reply') : t('Caption')}
          rows={2}
          value={draft}
          maxLength={photo.status === 'idle' ? REPLY_MAX : PHOTO_CAPTION_MAX}
          disabled={busy || notice !== null}
          onChange={(e) => {
            if (draft === '') draftHandover.current = current?.handedOverAt;
            setDraft(e.target.value);
          }}
        />
        {captionTooLong && (
          <p role="alert" className="text-caption font-semibold text-brand-700">
            {t('A caption can be {max} characters at most.', { max: PHOTO_CAPTION_MAX })}
          </p>
        )}
        {error && (
          <p role="alert" className="text-caption font-semibold text-brand-700">
            {t(error)}
          </p>
        )}
        <Button
          type="submit"
          loading={busy}
          disabled={
            notice !== null || photoBusy || captionTooLong || (draft.trim() === '' && !photoId)
          }
        >
          {t('Send')}
        </Button>
      </form>
    </section>
  );
}
