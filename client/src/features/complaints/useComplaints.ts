import { useEffect } from 'react';
import { useResource } from '../../lib/useResource';
import {
  fetchComplaintPhoto,
  fetchEscalated,
  fetchMyComplaints,
  fetchStoreComplaints,
  type ComplaintView,
} from '../../services/complaints';

// None of these is persisted: a complaint is a customer's own words, and must not outlive a sign-out.

/** The caller's own complaints, newest first. */
export const useMyComplaints = (enabled = true) =>
  useResource(fetchMyComplaints, { key: 'complaints:mine', enabled });

export const useStoreComplaints = (storeId: string, view: ComplaintView) =>
  useResource(() => fetchStoreComplaints(storeId, view), {
    key: `complaints:store:${storeId}:${view}`,
  });

export const useEscalatedComplaints = (view: ComplaintView) =>
  useResource(() => fetchEscalated(view), { key: `complaints:escalated:${view}` });

/**
 * A complaint's private photo as a local object URL, fetched with the session's token. The URL is revoked when the photo
 * is read again or the screen goes, so a blob never outlives what shows it.
 */
export function useComplaintPhoto(complaintId: string, enabled: boolean) {
  const photo = useResource(
    async () => URL.createObjectURL(await fetchComplaintPhoto(complaintId)),
    {
      key: `complaint-photo:${complaintId}`,
      enabled,
    },
  );
  const url = photo.data;
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  return { url, isLoading: photo.isLoading, error: photo.error, retry: photo.reload };
}
