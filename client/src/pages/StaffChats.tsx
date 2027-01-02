import { useEffect, useRef } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, MessageCircle } from 'lucide-react';
import { ButtonLink } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { LangSwitch } from '../components/LangSwitch';
import { Skeleton } from '../components/Skeleton';
import { useAuthStore } from '../features/auth/authStore';
import { ownedBranch } from '../features/manage/manageRules';
import { useMyBrands } from '../features/manage/useManage';
import { StaffNewOrderNotice } from '../features/orders/StaffNewOrderNotice';
import { ChatList } from '../features/whatsapp/ChatList';
import { ChatThread } from '../features/whatsapp/ChatThread';
import { useChatList, useChats } from '../features/whatsapp/useChats';
import { cn } from '../lib/cn';
import { rememberStore } from '../lib/hosts';
import { useT } from '../lib/i18n';
import { useMediaQuery } from '../lib/useMediaQuery';

/** From here the list and the thread sit side by side (P16, D7). */
const TWO_PANES = '(min-width: 48rem)';

/** The café's WhatsApp chats: a list and one open thread, as two panes, or one at a time on a phone. */
export function StaffChatsPage() {
  const t = useT();
  const navigate = useNavigate();
  const { storeSlug = '', chatId } = useParams();
  const fromList = (useLocation().state as { fromList?: boolean } | null)?.fromList === true;
  // The chat on screen now, for an answer that lands after the member moved on (or left the page).
  const openChat = useRef(chatId);
  useEffect(() => {
    openChat.current = chatId;
    return () => {
      openChat.current = undefined;
    };
  }, [chatId]);
  useEffect(() => {
    if (storeSlug) rememberStore(storeSlug);
  }, [storeSlug]);
  // The same people as the board (chat.reply): a member of this store, or the brand's owner.
  const membership = useAuthStore((s) =>
    s.user?.memberships.find((m) => m.storeSlug === storeSlug),
  );
  const isOwner = useAuthStore((s) => (s.user?.ownedBrands.length ?? 0) > 0);
  const brands = useMyBrands(isOwner && !membership);
  const branch = ownedBranch(brands.data, storeSlug);
  const storeId = membership?.storeId ?? branch?.id;
  const chats = useChats(storeId, true);
  const list = useChatList(storeId ?? '', chats);
  const wide = useMediaQuery(TWO_PANES);

  const board = `/staff/${encodeURIComponent(storeSlug)}`;
  const base = `${board}/chats`;
  // The board knows where to send everyone else (Manage for an admin or a template, home for a stranger).
  if (!membership && (!isOwner || (brands.data && !branch))) return <Navigate to={board} replace />;

  const inbox = chats.data?.inbox !== false;
  const off = !inbox && !chatId;
  // On a phone with a chat open, the thread has the screen; until the store is known there is no thread yet.
  const threadOnly = !wide && chatId !== undefined && storeId !== undefined;
  return (
    <div className="flex h-dvh flex-col">
      {/* On a phone with a chat open the thread's own header is the only one. */}
      <header
        className={cn(
          'flex flex-wrap items-center gap-2 border-b border-line px-3 py-1',
          threadOnly && 'sr-only',
        )}
      >
        {!threadOnly && (
          <ButtonLink
            variant="ghost"
            to={board}
            iconLeft={<ArrowLeft className="h-4 w-4" aria-hidden />}
          >
            {t('Back')}
          </ButtonLink>
        )}
        <h1 className="min-w-0 flex-1 text-lead font-bold">{t('WhatsApp')}</h1>
        {!threadOnly && <LangSwitch />}
      </header>
      {storeId && <StaffNewOrderNotice key={storeId} storeId={storeId} board={board} />}
      {!membership && !branch && brands.error ? (
        <ErrorState
          title={t('Unable to load your stores.')}
          message={brands.error.message}
          onRetry={brands.reload}
          unreachable={brands.error.isUnreachable}
        />
      ) : !storeId ? (
        <div className="space-y-3 p-3" aria-busy aria-label={t('Loading chats')}>
          <Skeleton className="h-16 rounded-tile" />
          <Skeleton className="h-16 rounded-tile" />
        </div>
      ) : off ? (
        <EmptyState icon={MessageCircle} tone="neutral" title={t('The WhatsApp inbox is off')} />
      ) : (
        <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1">
          {(wide || !chatId) && (
            <div
              className={cn(
                'min-h-0 overflow-y-auto pb-[env(safe-area-inset-bottom)]',
                wide ? 'w-88 shrink-0 border-r border-line' : 'flex-1',
              )}
            >
              <ChatList chats={chats} list={list} base={base} selectedId={chatId} replace={wide} />
            </div>
          )}
          {(wide || chatId) && (
            <div className="min-h-0 min-w-0 flex-1">
              {!chatId ? (
                <EmptyState
                  icon={MessageCircle}
                  tone="neutral"
                  title={t('Pick a chat to read it')}
                />
              ) : (
                <ChatThread
                  key={chatId}
                  storeId={storeId}
                  chatId={chatId}
                  chat={list.chats.find((c) => c.id === chatId)}
                  inbox={inbox}
                  backTo={wide ? undefined : base}
                  onReplied={chats.reload}
                  onReleased={() => {
                    chats.reload();
                    if (openChat.current !== chatId) return;
                    // Back to the list's own entry where there is one, as "All chats" does.
                    if (!wide && fromList) void navigate(-1);
                    else void navigate(base, { replace: true });
                  }}
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
