import { useEffect, useState } from 'react';
import { useConfig } from '../config/useConfig';
import { useResource } from '../../lib/useResource';
import {
  fetchComplaintPhoto,
  fetchEscalated,
  fetchMyComplaints,
  fetchStoreComplaints,
  type ComplaintView,
} from '../../services/complaints';
import type { Complaint } from '../../types/api';

// None of these is persisted: a complaint is a customer's own words, and must not outlive a sign-out.

/** Poll (every `polling.orderMs`, paused while the tab is hidden) only while a photo is still being checked. */
const usePhotoPoll = () => {
  const { polling } = useConfig();
  return (list: Pick<Complaint, 'photo'>[]) =>
    list.some((c) => c.photo === 'PROCESSING') ? polling.orderMs : null;
};

/** The caller's own complaints, newest first. */
export const useMyComplaints = (enabled = true) =>
  useResource(fetchMyComplaints, {
    key: 'complaints:mine',
    enabled,
    pollInterval: usePhotoPoll(),
  });

export const useStoreComplaints = (storeId: string, view: ComplaintView) =>
  useResource(() => fetchStoreComplaints(storeId, view), {
    key: `complaints:store:${storeId}:${view}`,
    pollInterval: usePhotoPoll(),
  });

export const useEscalatedComplaints = (view: ComplaintView, enabled = true) => {
  // useResource notes a key only while enabled, so Answered, off, Answered again would look unchanged and show the old
  // list. Counting each time the read is switched off makes it a new key.
  const [wasEnabled, setWasEnabled] = useState(enabled);
  const [offs, setOffs] = useState(0);
  if (enabled !== wasEnabled) {
    setWasEnabled(enabled);
    if (!enabled) setOffs(offs + 1);
  }
  return useResource(() => fetchEscalated(view), {
    key: `complaints:escalated:${view}:${offs}`,
    enabled,
    pollInterval: usePhotoPoll(),
  });
};

/**
 * A complaint's private photo as a local object URL, fetched with the session's token. The read returns the Blob; the
 * URL is made for the accepted Blob and revoked when it changes or the screen goes, so a read that useResource
 * discards never leaks one.
 */
export function useComplaintPhoto(complaintId: string, enabled: boolean) {
  const photo = useResource(() => fetchComplaintPhoto(complaintId), {
    key: `complaint-photo:${complaintId}`,
    enabled,
  });
  const blob = photo.data;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return;
    const made = URL.createObjectURL(blob);
    let live = true;
    // Handed to state a tick later, so an effect that is torn down at once (StrictMode) never shows a revoked URL.
    void Promise.resolve().then(() => live && setUrl(made));
    return () => {
      live = false;
      URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [blob]);
  return { url, isLoading: photo.isLoading, error: photo.error, retry: photo.reload };
}
