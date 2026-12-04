import { useCallback, useEffect, useState } from 'react';
import { tr } from '../../lib/i18n';
import { logger } from '../../lib/logger';
import { ApiError } from '../../services/api';
import { registerPush, unregisterPush } from '../../services/notifications';
import { useConfig } from '../config/useConfig';
import {
  needsHomeScreen,
  PUSH_WORKER_URL,
  pushSupported,
  saveSubscriptionId,
  savedSubscriptionId,
  urlBase64ToBytes,
} from './notificationRules';

/**
 * Web Push on this device. The worker is registered only inside `subscribe()`, on the user's tap: a visitor who never
 * opts in never installs one. Permission is asked first, after that tap, never on load. `pushFlag` is a store-aware
 * reading of `notifications_push` (the staff board); without it the site-wide flag decides (the customer side).
 */
export function usePush(pushFlag?: boolean) {
  const config = useConfig();
  const publicKey = config.push?.publicKey ?? null;
  const enabled = publicKey !== null && (pushFlag ?? config.features.notifications_push === true);
  const supported = pushSupported();
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    supported ? Notification.permission : 'unsupported',
  );
  const [subscribed, setSubscribed] = useState(false);
  const [checked, setChecked] = useState(!supported);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reads an existing registration without creating one: getRegistration never installs a worker.
  useEffect(() => {
    if (!supported) return;
    let live = true;
    navigator.serviceWorker
      .getRegistration(PUSH_WORKER_URL)
      .then((reg) => reg?.pushManager.getSubscription())
      .then((sub) => {
        if (live) setSubscribed(Boolean(sub));
      })
      .catch(() => {})
      .finally(() => {
        if (live) setChecked(true);
      });
    return () => {
      live = false;
    };
  }, [supported]);

  const subscribe = useCallback(async () => {
    if (!supported || publicKey === null) return;
    setBusy(true);
    setError(null);
    // Only a subscription this attempt created is undone on failure: another tab's working one is left alone.
    let created: PushSubscription | null = null;
    try {
      const answer = await Notification.requestPermission();
      setPermission(answer);
      if (answer !== 'granted') return;
      const reg = await navigator.serviceWorker.register(PUSH_WORKER_URL);
      await navigator.serviceWorker.ready;
      const key = urlBase64ToBytes(publicKey);
      let browserSub = await reg.pushManager.getSubscription();
      // One made under an old VAPID key (rotated since) is dead: the push service refuses pushes signed with the new one.
      if (browserSub && !sameKey(browserSub.options.applicationServerKey, key)) {
        await browserSub.unsubscribe();
        browserSub = null;
      }
      browserSub ??= created = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      });
      saveSubscriptionId(await registerPush(browserSub.toJSON()));
      setSubscribed(true);
    } catch (err) {
      // Not left half-done: a browser subscription the server never heard of would look "on" and never ping.
      await created?.unsubscribe().catch(() => {});
      logger.warn('Push subscribe failed', { error: err instanceof Error ? err.name : 'Unknown' });
      setError(
        err instanceof ApiError ? err.message : tr("Couldn't turn notifications on. Try again."),
      );
    } finally {
      setBusy(false);
    }
  }, [supported, publicKey]);

  const unsubscribe = useCallback(async () => {
    if (!supported) return;
    setBusy(true);
    setError(null);
    try {
      const id = savedSubscriptionId();
      // 404: the server already dropped it (revoked, or the device moved to another account); still unsubscribe here.
      if (id)
        await unregisterPush(id).catch((err: unknown) => {
          if (!(err instanceof ApiError && err.status === 404)) throw err;
        });
      const reg = await navigator.serviceWorker.getRegistration(PUSH_WORKER_URL);
      await (await reg?.pushManager.getSubscription())?.unsubscribe();
      saveSubscriptionId(null);
      setSubscribed(false);
    } catch (err) {
      logger.warn('Push unsubscribe failed', {
        error: err instanceof Error ? err.name : 'Unknown',
      });
      setError(
        err instanceof ApiError ? err.message : tr("Couldn't turn notifications off. Try again."),
      );
    } finally {
      setBusy(false);
    }
  }, [supported]);

  return {
    /** The server has push configured and the flag is on (says nothing about this browser). */
    enabled,
    supported,
    homeScreenFirst: needsHomeScreen(),
    permission,
    subscribed,
    /** False until the first look at an existing subscription, so the card never flashes for a subscribed device. */
    checked,
    busy,
    error,
    subscribe,
    unsubscribe,
  };
}

function sameKey(current: ArrayBuffer | null, wanted: Uint8Array): boolean {
  if (!current || current.byteLength !== wanted.byteLength) return false;
  const bytes = new Uint8Array(current);
  return bytes.every((byte, i) => byte === wanted[i]);
}
