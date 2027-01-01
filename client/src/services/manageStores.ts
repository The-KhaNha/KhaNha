import type {
  ManageStoreResponse,
  ManagedStore,
  MyBrand,
  StoreScheduleResponse,
} from '../types/api';
import { request } from './api';

const store = (storeId: string, tail = '') => `/stores/${encodeURIComponent(storeId)}${tail}`;

/** The fields of a branch's profile the owner and its managers edit; `null` clears a place or the phone. */
export interface StoreProfileInput {
  name?: string;
  tagline?: string;
  description?: string;
  area?: string | null;
  addressLine?: string | null;
  contactPhone?: string | null;
  /** The café's own WhatsApp number (P7-B.3b); null clears it. */
  supportWhatsappNumber?: string | null;
  /** Cuisine tag ids from `discovery.tags`, at most three; [] clears them. */
  tags?: string[];
  /** Where the café is (P12.2); null clears it. */
  location?: { lat: number; lng: number } | null;
  /** A processed upload of this store; null removes the photo, absent keeps it. */
  imageUploadId?: string | null;
}

export const fetchMyBrands = async () =>
  (await request<{ brands: MyBrand[] }>('/brands/mine')).brands;

/** Opens a DRAFT branch, a copy of the brand's template. `slug` omitted: the server makes one from the name. */
export const openBranch = async (
  brandId: string,
  input: { name: string; slug?: string; area?: string; addressLine?: string },
) =>
  (
    await request<{ store: ManagedStore }>(`/brands/${encodeURIComponent(brandId)}/stores`, {
      method: 'POST',
      body: input,
    })
  ).store;

export const fetchManagedStore = (storeId: string) =>
  request<ManageStoreResponse>(store(storeId, '/manage'));

export const fetchManagedHours = (storeId: string) =>
  request<StoreScheduleResponse>(store(storeId, '/manage/hours'));

export const updateStoreProfile = async (storeId: string, input: StoreProfileInput) =>
  (
    await request<{ store: ManagedStore }>(store(storeId, '/profile'), {
      method: 'PATCH',
      body: input,
    })
  ).store;

export const publishStore = async (storeId: string) =>
  (await request<{ store: ManagedStore }>(store(storeId, '/publish'), { method: 'POST' })).store;

export const unpublishStore = async (storeId: string) =>
  (await request<{ store: ManagedStore }>(store(storeId, '/unpublish'), { method: 'POST' })).store;

/** What a template push may overwrite; stock, availability, order and popularity never move. */
export type PushField = 'name' | 'description' | 'price' | 'category' | 'diet' | 'photo';

/** Sends chosen fields of template items to chosen branches; answers how many copies changed or were made. */
export const pushTemplate = async (
  brandId: string,
  body: { itemIds: string[]; storeIds: string[]; fields: PushField[] },
) =>
  (
    await request<{ updated: number }>(`/brands/${encodeURIComponent(brandId)}/template/push`, {
      method: 'POST',
      body,
    })
  ).updated;

/** What confirms a delete: the name typed, and the emailed code once the server asked for one (400 on `code`). */
export interface ArchiveConfirmation {
  confirmName: string;
  code?: string;
}

/**
 * Deletes (archives) a branch: the owner only. 400 on `code` asks for the emailed code, 403 MFA_REQUIRED for the
 * authenticator's, 409 ORDERS_OPEN while orders are open; a repeat answers the archived store.
 */
export const archiveStore = async (storeId: string, body: ArchiveConfirmation) =>
  (await request<{ store: ManagedStore }>(store(storeId, '/archive'), { method: 'POST', body }))
    .store;

/** Archives a chain whose branches are all deleted, its template too; answers it as My brands lists it. */
export const archiveChain = async (brandId: string, body: ArchiveConfirmation) =>
  (
    await request<{ brand: MyBrand }>(`/brands/${encodeURIComponent(brandId)}/archive`, {
      method: 'POST',
      body,
    })
  ).brand;
