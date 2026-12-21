import type { StoreWhatsApp, WhatsAppLink } from '../types/api';
import { request } from './api';

/** A fresh link that opens `storeId`'s WhatsApp chat with "LINK <code>" typed in (P7-B.3a). */
export async function createWhatsAppLink(storeId: string): Promise<WhatsAppLink> {
  const { link } = await request<{ link: WhatsAppLink }>('/me/whatsapp/link-code', {
    method: 'POST',
    body: { storeId },
  });
  return link;
}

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
  body: Pick<StoreWhatsApp, 'phoneNumberId' | 'number' | 'status'>,
): Promise<StoreWhatsApp> {
  const { store } = await request<{ store: StoreWhatsApp }>(
    `/admin/stores/${encodeURIComponent(storeId)}/whatsapp`,
    { method: 'PATCH', body },
  );
  return store;
}
