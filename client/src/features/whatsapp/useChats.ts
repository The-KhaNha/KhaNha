import { useConfig } from '../config/useConfig';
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
