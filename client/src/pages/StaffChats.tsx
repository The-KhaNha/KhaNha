import { useEffect } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, MessageCircle } from 'lucide-react';
import { ButtonLink } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { LangSwitch } from '../components/LangSwitch';
import { useAuthStore } from '../features/auth/authStore';
import { ownedBranch } from '../features/manage/manageRules';
import { useMyBrands } from '../features/manage/useManage';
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
  return (
    <div className="flex h-dvh flex-col">
      {/* On a phone with a chat open the thread's own header is the only one. */}
      <header
        className={cn(
          'flex flex-wrap items-center gap-2 border-b border-line px-3 py-1',
          !wide && chatId && 'sr-only',
        )}
      >
        {(wide || !chatId) && (
          <ButtonLink
            variant="ghost"
            to={board}
            iconLeft={<ArrowLeft className="h-4 w-4" aria-hidden />}
          >
            {t('Back')}
          </ButtonLink>
        )}
        <h1 className="min-w-0 flex-1 text-lead font-bold">{t('WhatsApp')}</h1>
        {(wide || !chatId) && <LangSwitch />}
      </header>
      {!membership && !branch && brands.error ? (
        <ErrorState
          title={t('Unable to load your stores.')}
          message={brands.error.message}
          onRetry={brands.reload}
          unreachable={brands.error.isUnreachable}
        />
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
                storeId && (
                  <ChatThread
                    key={chatId}
                    storeId={storeId}
                    chatId={chatId}
                    chat={list.chats.find((c) => c.id === chatId)}
                    inbox={inbox}
                    backTo={wide ? undefined : base}
                    onReleased={() => {
                      chats.reload();
                      void navigate(base, { replace: true });
                    }}
                  />
                )
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
