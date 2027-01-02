import type {
  CartHandoff,
  MediaUpload,
  OrderWhatsAppLink,
  StoreWhatsApp,
  WhatsAppChat,
  WhatsAppChatMessage,
  WhatsAppLink,
  UploadTarget,
} from '../types/api';
import { request } from './api';

/** A fresh link that opens `storeId`'s WhatsApp chat with "LINK <code>" typed in (P7-B.3a). */
export async function createWhatsAppLink(storeId: string): Promise<WhatsAppLink> {
  const { link } = await request<{ link: WhatsAppLink }>('/me/whatsapp/link-code', {
    method: 'POST',
    body: { storeId },
  });
  return link;
}

/** The chat's cart behind a "Review and pay" link, once (P7-B PR 26): a second read is 404. Works signed out. */
export async function claimCartHandoff(token: string): Promise<CartHandoff> {
  const { handoff } = await request<{ handoff: CartHandoff }>('/cart-handoffs/claim', {
    method: 'POST',
    body: { token },
    // Public: a guest's claim must not wait on (or fail with) loading the sign-in client.
    auth: false,
  });
  return handoff;
}

/** "Get updates on WhatsApp?" on an order page: linked at once when the order came from the chat, else a link code. */
export const linkWhatsAppFromOrder = (orderId: string) =>
  request<OrderWhatsAppLink>(`/orders/${encodeURIComponent(orderId)}/whatsapp-link`, {
    method: 'POST',
  });

/** Order updates on WhatsApp on or off for the caller's linked chat. */
export async function setWhatsAppUpdates(updates: boolean): Promise<void> {
  await request<null>('/me/whatsapp', { method: 'PATCH', body: { updates } });
}

/** Unlinks the caller's chat. */
export async function disconnectWhatsApp(): Promise<void> {
  await request<null>('/me/whatsapp', { method: 'DELETE' });
}

/** Admin: every store's WhatsApp number. */
export async function fetchStoreWhatsApp(): Promise<StoreWhatsApp[]> {
  const { stores } = await request<{ stores: StoreWhatsApp[] }>('/admin/stores/whatsapp');
  return stores;
}

/** Admin: records the number Meta approved for a store, and its state. */
export async function setStoreWhatsApp(
  storeId: string,
  body: Pick<StoreWhatsApp, 'phoneNumberId' | 'number' | 'status' | 'shared'>,
): Promise<StoreWhatsApp> {
  const { store } = await request<{ store: StoreWhatsApp }>(
    `/admin/stores/${encodeURIComponent(storeId)}/whatsapp`,
    { method: 'PATCH', body },
  );
  return store;
}

const chats = (storeId: string, path = '') => `/stores/${encodeURIComponent(storeId)}/chats${path}`;

const olderThan = (before?: string) => (before ? `?before=${encodeURIComponent(before)}` : '');

/** One page of the store's chats, and whether its inbox is on; `before` is the previous page's `nextCursor`. */
export const fetchChats = (storeId: string, before?: string) =>
  request<{ inbox: boolean; chats: WhatsAppChat[]; nextCursor: string | null }>(
    chats(storeId, olderThan(before)),
  );

/** One chat with its newest messages (or those before the ISO time `before`), oldest first. */
export const fetchChatThread = (storeId: string, chatId: string, before?: string) =>
  request<{ chat: WhatsAppChat; messages: WhatsAppChatMessage[] }>(
    chats(storeId, `/${encodeURIComponent(chatId)}/messages${olderThan(before)}`),
  );

/** A customer's photo or sticker in a chat, as bytes fetched with the session's token (P16 PR 06). */
export const fetchChatMedia = (storeId: string, chatId: string, messageId: string): Promise<Blob> =>
  request<Blob>(
    chats(storeId, `/${encodeURIComponent(chatId)}/media/${encodeURIComponent(messageId)}`),
    { asBlob: true },
  );

/** A member's photo for a chat (P16 PR 07): starts its private upload; where to send the bytes. */
export const startChatPhoto = (
  storeId: string,
  chatId: string,
  photo: Blob,
  signal?: AbortSignal,
) =>
  request<{ uploadId: string; upload: UploadTarget }>(
    chats(storeId, `/${encodeURIComponent(chatId)}/photo-uploads`),
    { method: 'POST', body: { contentType: photo.type, byteSize: photo.size }, signal },
  );

/** Checks the sent photo and hands it to the media worker. Its `url` is empty: a private photo has none. */
export const completeChatPhoto = async (
  storeId: string,
  chatId: string,
  uploadId: string,
  signal?: AbortSignal,
) =>
  (
    await request<{ upload: MediaUpload }>(
      chats(
        storeId,
        `/${encodeURIComponent(chatId)}/photo-uploads/${encodeURIComponent(uploadId)}/complete`,
      ),
      { method: 'POST', signal },
    )
  ).upload;

/** The member's own chat photo upload, while the worker re-encodes it. */
export const fetchChatPhotoUpload = async (
  storeId: string,
  chatId: string,
  uploadId: string,
  signal?: AbortSignal,
) =>
  (
    await request<{ upload: MediaUpload }>(
      chats(
        storeId,
        `/${encodeURIComponent(chatId)}/photo-uploads/${encodeURIComponent(uploadId)}`,
      ),
      { signal },
    )
  ).upload;

/** A staff reply, sent from the café's number. */
export async function sendChatReply(
  storeId: string,
  chatId: string,
  body: string,
  /** One per draft, kept until it is sent: the server never sends the same draft twice. */
  clientKey: string,
  /** The handover the member is reading: a chat handed over again since is 409 CHAT_HANDED_OVER_AGAIN. */
  handedOverAt: string | null,
  /** A photo the member uploaded for this chat (P16 PR 07); `body` is then its optional caption. */
  photoUploadId?: string,
): Promise<WhatsAppChatMessage> {
  const { message } = await request<{ message: WhatsAppChatMessage }>(
    chats(storeId, `/${encodeURIComponent(chatId)}/messages`),
    {
      method: 'POST',
      body: {
        body,
        clientKey,
        ...(handedOverAt && { handedOverAt }),
        ...(photoUploadId && { photoUploadId }),
      },
    },
  );
  return message;
}

/** "Hand back to the bot": the chat leaves the inbox, unless it was handed over again since `handedOverAt`. */
export async function releaseChat(
  storeId: string,
  chatId: string,
  handedOverAt: string | null,
): Promise<void> {
  await request<null>(chats(storeId, `/${encodeURIComponent(chatId)}/release`), {
    method: 'POST',
    body: handedOverAt ? { handedOverAt } : {},
  });
}
