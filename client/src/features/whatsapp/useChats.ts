import { useState } from 'react';
import { useConfig } from '../config/useConfig';
import { errorText } from '../../lib/errorText';
import { tr } from '../../lib/i18n';
import { useResource } from '../../lib/useResource';
import { fetchChats, fetchChatThread } from '../../services/whatsapp';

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

/**
 * Every item seen in the polled first page plus the older pages loaded by hand, the latest copy of each winning. Kept,
 * not concatenated: what new arrivals push off the first page would otherwise fall between it and the older pages.
 * With `range`, the page is a contiguous stretch in time: it replaces all that is kept from its oldest item on (all of
 * it when the page is short, so the whole history), and a row the server deleted leaves.
 */
function useKept<T extends { id: string }>(
  latest: T[] | undefined,
  range?: { timeOf: (x: T) => string; pageSize: number },
) {
  const [state, setState] = useState(() => ({
    latest: undefined as T[] | undefined,
    kept: new Map<string, T>(),
  }));
  if (latest !== state.latest) {
    let before = [...state.kept];
    if (range && latest) {
      const times = latest.map(range.timeOf).sort();
      const oldest = latest.length < range.pageSize ? '' : times[0]!;
      before = before.filter(([, x]) => range.timeOf(x) < oldest);
    }
    setState({
      latest,
      kept: new Map([...before, ...(latest ?? []).map((x) => [x.id, x] as const)]),
    });
  }
  return {
    items: [...state.kept.values()],
    addOlder: (older: T[]) =>
      setState((s) => ({
        ...s,
        kept: new Map([...older.map((x) => [x.id, x] as const), ...s.kept]),
      })),
  };
}

/** One tap's load of older items: its busy flag and its failure. */
function useOlder() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(load: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await load();
    } catch (err) {
      setError(errorText(err, tr('Something went wrong.')));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

/** The inbox's chats across its pages, the customer's latest first, one per id. */
export function useChatList(storeId: string, chats: ReturnType<typeof useChats>) {
  const { items, addOlder } = useKept(chats.data?.chats);
  const older = useOlder();
  const [cursor, setCursor] = useState<string | null>();
  const next = cursor === undefined ? chats.data?.nextCursor : cursor;
  // The first page carries every chat the staff have: one kept from before and gone from it went back to the bot.
  const staff = new Set(chats.data?.chats.map((c) => c.id));
  return {
    chats:
      chats.data?.inbox === false
        ? []
        : items
            .map((c) =>
              c.mode === 'STAFF' && !staff.has(c.id) ? { ...c, mode: 'BOT' as const } : c,
            )
            .sort((a, b) => b.lastInboundAt.localeCompare(a.lastInboundAt)),
    hasMore: Boolean(next),
    loadingMore: older.busy,
    moreError: older.error,
    loadMore: () =>
      void older.run(async () => {
        const page = await fetchChats(storeId, next ?? undefined);
        addOlder(page.chats);
        setCursor(page.nextCursor);
      }),
  };
}

/** One chat's thread with its older messages, oldest first. `onOlder` runs just before they are added. */
export function useThreadMessages(storeId: string, chatId: string, onOlder: () => void) {
  const thread = useChatThread(storeId, chatId);
  const { items, addOlder } = useKept(thread.data?.messages, {
    timeOf: (m) => m.createdAt,
    pageSize: MESSAGE_PAGE,
  });
  const older = useOlder();
  const [more, setMore] = useState<boolean>();
  const messages = items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    thread,
    messages,
    hasEarlier: more ?? (thread.data?.messages.length ?? 0) >= MESSAGE_PAGE,
    loadingEarlier: older.busy,
    earlierError: older.error,
    loadEarlier: () =>
      void older.run(async () => {
        const page = await fetchChatThread(storeId, chatId, messages[0]?.createdAt);
        onOlder();
        addOlder(page.messages);
        setMore(page.messages.length >= MESSAGE_PAGE);
      }),
  };
}
