import type { Announcement } from '../types/api';
import { request } from './api';

/** A store's slides, or the platform's notices when `storeId` is null (an admin's). */
const base = (storeId: string | null, tail = '') =>
  `${storeId === null ? '/admin' : `/stores/${encodeURIComponent(storeId)}`}/announcements${tail}`;

/** What a save sends; left out, a field keeps its value (a new slide: none, last in order, from now, no end). */
export interface AnnouncementInput {
  kind?: Announcement['kind'];
  title?: string;
  body?: string | null;
  /** A processed upload of the store; null removes the photo. Not for a platform notice. */
  imageUploadId?: string | null;
  /** One of the store's items; not for a platform notice. */
  menuItemId?: string | null;
  position?: number;
  startsAt?: string;
  endsAt?: string | null;
}

export const fetchAnnouncements = async (storeId: string | null) =>
  (await request<{ announcements: Announcement[] }>(base(storeId))).announcements;

export const createAnnouncement = async (storeId: string | null, input: AnnouncementInput) =>
  (await request<{ announcement: Announcement }>(base(storeId), { method: 'POST', body: input }))
    .announcement;

export const updateAnnouncement = async (
  storeId: string | null,
  id: string,
  input: AnnouncementInput,
) =>
  (
    await request<{ announcement: Announcement }>(base(storeId, `/${encodeURIComponent(id)}`), {
      method: 'PATCH',
      body: input,
    })
  ).announcement;

export const deleteAnnouncement = (storeId: string | null, id: string) =>
  request<void>(base(storeId, `/${encodeURIComponent(id)}`), { method: 'DELETE' });
