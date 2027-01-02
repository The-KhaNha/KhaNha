import { useState } from 'react';
import { useConfig } from '../config/useConfig';
import { errorText } from '../../lib/errorText';
import { tr } from '../../lib/i18n';
import { useResource } from '../../lib/useResource';
import { ApiError } from '../../services/api';
import { fetchChats, fetchChatThread } from '../../services/whatsapp';
import type { WhatsAppChat, WhatsAppChatMessage } from '../../types/api';

// Never persisted: chats are customers' words (CLAUDE.md §2c). Both poll at the board's pace, paused while hidden.

/** The store's WhatsApp inbox, polled while `enabled` (the `whatsapp_chat` flag is on for the store). */
export function useChats(storeId: string | undefined, enabled: boolean) {
  const { polling } = useConfig();
  return useResource(() => fetchChats(storeId ?? ''), {
    key: `whatsapp:chats:${storeId ?? ''}`,
    enabled: enabled && storeId !== undefined,
    pollInterval: () => polling.staffBoardMs,
  });
}

/** One chat's thread, polled while it is open. */
export function useChatThread(storeId: string, chatId: string) {
  const { polling } = useConfig();
  return useResource(() => fetchChatThread(storeId, chatId), {
    key: `whatsapp:thread:${storeId}:${chatId}`,
    pollInterval: () => polling.staffBoardMs,
  });
}

/** The server's page of messages (MESSAGES_MAX): a shorter one has nothing older. */
const MESSAGE_PAGE = 200;
/** The server's page of chats, and the most STAFF chats its first page adds (CHATS_MAX). */
const CHAT_PAGE = 100;

/**
 * Every item seen in the polled first page plus the older pages loaded by hand, the latest copy of each winning. Kept,
 * not concatenated: what new arrivals push off the first page would otherwise fall between it and the older pages.
 * `from` is where the page's unbroken stretch in time starts ('' when it holds everything). When all that is kept is
 * older than that (a long pause), items may be missing in between: the kept ones and the paging position `older` are
 * dropped, so paging starts again from the new page. With `replace`, the page also stands for all that is kept from
 * `from` on, so a row the server deleted leaves.
 */
function useKept<T extends { id: string }, P>(
  latest: T[] | undefined,
  { timeOf, from, replace }: { timeOf: (x: T) => string; from: string; replace?: boolean },
) {
  const [state, setState] = useState(() => ({
    latest: undefined as T[] | undefined,
    kept: new Map<string, T>(),
    older: undefined as P | undefined,
  }));
  if (latest !== state.latest) {
    let before = [...state.kept];
    const gap = before.length > 0 && before.every(([, x]) => timeOf(x) < from);
    if (gap) before = [];
    else if (replace && latest) before = before.filter(([, x]) => timeOf(x) < from);
    setState({
      latest,
      kept: new Map([...before, ...(latest ?? []).map((x) => [x.id, x] as const)]),
      older: gap ? undefined : state.older,
    });
  }
  return {
    items: [...state.kept.values()],
    /** Where paging by hand has got to; undefined until a page is loaded (or after a gap). */
    older: state.older,
    addOlder: (items: T[], older: P) =>
      setState((s) => ({
        ...s,
        kept: new Map([...items.map((x) => [x.id, x] as const), ...s.kept]),
        older,
      })),
  };
}

/** One tap's load of older items: its busy flag and its failure. */
function useOlder() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; unreachable: boolean } | null>(null);
  async function run(load: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await load();
    } catch (err) {
      setError({
        message: errorText(err, tr('Something went wrong.')),
        unreachable: err instanceof ApiError && err.isUnreachable,
      });
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

/** The inbox's chats across its pages, the customer's latest first, one per id. */
export function useChatList(storeId: string, chats: ReturnType<typeof useChats>) {
  const nextCursor = chats.data?.nextCursor;
  const {
    items,
    older: cursor,
    addOlder,
  } = useKept<WhatsAppChat, string | null>(chats.data?.chats, {
    timeOf: (c) => c.lastInboundAt,
    // The cursor is `<time>_<id>` of the oldest chat of the page itself, not of the staff chats added to it.
    from: nextCursor?.slice(0, nextCursor.lastIndexOf('_')) ?? '',
  });
  const older = useOlder();
  const next = cursor === undefined ? nextCursor : cursor;
  // The first page carries the staff's chats: one kept from before and gone from it went back to the bot, unless the
  // page holds as many as the server adds, when there may be more.
  const staff = new Set(chats.data?.chats.map((c) => c.id));
  const allStaff = (chats.data?.chats.filter((c) => c.mode === 'STAFF').length ?? 0) < CHAT_PAGE;
  return {
    chats:
      chats.data?.inbox === false
        ? []
        : items
            .map((c) =>
              allStaff && c.mode === 'STAFF' && !staff.has(c.id)
                ? { ...c, mode: 'BOT' as const }
                : c,
            )
            .sort((a, b) => b.lastInboundAt.localeCompare(a.lastInboundAt)),
    hasMore: Boolean(next),
    loadingMore: older.busy,
    moreError: older.error,
    loadMore: () =>
      void older.run(async () => {
        const page = await fetchChats(storeId, next ?? undefined);
        addOlder(page.chats, page.nextCursor);
      }),
  };
}

/** One chat's thread with its older messages, oldest first. `onOlder` runs just before they are added. */
export function useThreadMessages(storeId: string, chatId: string, onOlder: () => void) {
  const thread = useChatThread(storeId, chatId);
  const latest = thread.data?.messages;
  const full = (latest?.length ?? 0) >= MESSAGE_PAGE;
  const {
    items,
    older: more,
    addOlder,
  } = useKept<WhatsAppChatMessage, boolean>(latest, {
    timeOf: (m) => m.createdAt,
    from: full ? latest!.map((m) => m.createdAt).sort()[0]! : '',
    replace: true,
  });
  const older = useOlder();
  const messages = items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    thread,
    messages,
    hasEarlier: more ?? full,
    loadingEarlier: older.busy,
    earlierError: older.error,
    loadEarlier: () =>
      void older.run(async () => {
        const page = await fetchChatThread(storeId, chatId, messages[0]?.createdAt);
        onOlder();
        addOlder(page.messages, page.messages.length >= MESSAGE_PAGE);
      }),
  };
}
