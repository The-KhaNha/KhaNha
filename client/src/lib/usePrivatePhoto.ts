import { useEffect, useState } from 'react';
import { useResource } from './useResource';

/**
 * A private photo as a local object URL, fetched with the session's token (a complaint's, a chat's): there is no URL
 * that works without it. The read returns the Blob; the URL is made for the accepted Blob and revoked when it changes
 * or the screen goes, so a read that useResource discards never leaks one. Never persisted.
 */
export function usePrivatePhoto(key: string, load: () => Promise<Blob>, enabled: boolean) {
  const photo = useResource(load, { key, enabled });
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
