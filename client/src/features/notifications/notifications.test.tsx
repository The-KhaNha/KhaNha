import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/api';
import type { AskState } from './notificationRules';

const { registerPush, unregisterPush, config } = vi.hoisted(() => ({
  registerPush: vi.fn<(sub: unknown) => Promise<string>>(),
  unregisterPush: vi.fn<(id: string) => Promise<void>>(),
  config: {
    current: { push: { publicKey: 'BAAA' }, features: { notifications_push: true } } as {
      push: { publicKey: string } | null;
      features: Record<string, boolean>;
    },
  },
}));
vi.mock('../../services/notifications', () => ({ registerPush, unregisterPush }));
vi.mock('../config/useConfig', () => ({ useConfig: () => config.current }));

const { usePush } = await import('./usePush');
const { PushAsk } = await import('./PushAsk');
const { forgetDevicePush, savedSubscriptionId, saveSubscriptionId, shouldAsk, urlBase64ToBytes } =
  await import('./notificationRules');

const sub = {
  toJSON: () => ({
    endpoint: 'https://fcm.googleapis.com/fcm/send/x',
    keys: { p256dh: 'k', auth: 'a' },
  }),
  unsubscribe: vi.fn(() => Promise.resolve(true)),
  // Made under the configured key ('BAAA' decodes to these bytes).
  options: { applicationServerKey: new Uint8Array([4, 0, 0]).buffer as ArrayBuffer | null },
};
const pushManager = {
  subscribe: vi.fn(() => Promise.resolve(sub)),
  getSubscription: vi.fn<() => Promise<typeof sub | null>>(() => Promise.resolve(null)),
};
const registration = { pushManager };
const serviceWorker = {
  register: vi.fn(() => Promise.resolve(registration)),
  ready: Promise.resolve(registration),
  getRegistration: vi.fn<() => Promise<typeof registration | undefined>>(() =>
    Promise.resolve(undefined),
  ),
};
const requestPermission = vi.fn<() => Promise<NotificationPermission>>();

function install(permission: NotificationPermission = 'default') {
  Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorker, configurable: true });
  Object.defineProperty(window, 'PushManager', { value: class {}, configurable: true });
  Object.defineProperty(window, 'Notification', {
    value: { permission, requestPermission },
    configurable: true,
  });
}
function uninstall() {
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(window, 'PushManager');
  Reflect.deleteProperty(window, 'Notification');
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  config.current = { push: { publicKey: 'BAAA' }, features: { notifications_push: true } };
  requestPermission.mockResolvedValue('granted');
  registerPush.mockResolvedValue('sub-1');
  unregisterPush.mockResolvedValue();
  pushManager.getSubscription.mockResolvedValue(null);
  serviceWorker.getRegistration.mockResolvedValue(undefined);
});
afterEach(uninstall);

describe('usePush', () => {
  it('is unsupported without a service worker, and registers nothing on load', async () => {
    const { result } = renderHook(() => usePush());
    expect(result.current.supported).toBe(false);
    expect(result.current.permission).toBe('unsupported');
    await act(() => result.current.subscribe());
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('never registers the worker on load, only inside subscribe', async () => {
    install();
    const { result } = renderHook(() => usePush());
    await waitFor(() => expect(result.current.checked).toBe(true));
    expect(serviceWorker.register).not.toHaveBeenCalled();
  });

  it('a refusal registers nothing and posts nothing', async () => {
    install();
    requestPermission.mockResolvedValue('denied');
    const { result } = renderHook(() => usePush());
    await act(() => result.current.subscribe());
    expect(result.current.permission).toBe('denied');
    expect(serviceWorker.register).not.toHaveBeenCalled();
    expect(registerPush).not.toHaveBeenCalled();
  });

  it('subscribe asks, registers the worker, subscribes with the key and posts once', async () => {
    install();
    const { result } = renderHook(() => usePush());
    await waitFor(() => expect(result.current.checked).toBe(true));
    await act(() => result.current.subscribe());
    expect(serviceWorker.register).toHaveBeenCalledWith('/sw.js');
    expect(pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    });
    expect(registerPush).toHaveBeenCalledTimes(1);
    expect(result.current.subscribed).toBe(true);
    expect(localStorage.getItem('khanha_push_subscription')).toBe('sub-1');
  });

  it('a failed post undoes the browser subscription and offers a retry', async () => {
    install();
    registerPush.mockRejectedValue(new ApiError(500, 'INTERNAL', 'Boom'));
    const { result } = renderHook(() => usePush());
    await act(() => result.current.subscribe());
    expect(sub.unsubscribe).toHaveBeenCalled();
    expect(result.current.subscribed).toBe(false);
    expect(result.current.error).toBe('Boom');
  });

  it('a failed post keeps a subscription another tab already made', async () => {
    install();
    serviceWorker.getRegistration.mockResolvedValue(undefined);
    pushManager.getSubscription.mockResolvedValue(sub);
    registerPush.mockRejectedValue(new ApiError(500, 'INTERNAL', 'Boom'));
    const { result } = renderHook(() => usePush());
    await act(() => result.current.subscribe());
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(sub.unsubscribe).not.toHaveBeenCalled();
    expect(result.current.error).toBe('Boom');
  });

  it('replaces a subscription made under an old VAPID key instead of reusing it', async () => {
    install();
    const stale = {
      ...sub,
      unsubscribe: vi.fn(() => Promise.resolve(true)),
      options: { applicationServerKey: new Uint8Array([9, 9, 9]).buffer as ArrayBuffer | null },
    };
    pushManager.getSubscription.mockResolvedValue(stale);
    const { result } = renderHook(() => usePush());
    await act(() => result.current.subscribe());
    expect(stale.unsubscribe).toHaveBeenCalled();
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(result.current.subscribed).toBe(true);
  });

  it('unsubscribe deletes the saved id, then the browser subscription', async () => {
    install('granted');
    localStorage.setItem('khanha_push_subscription', 'sub-1');
    serviceWorker.getRegistration.mockResolvedValue(registration);
    pushManager.getSubscription.mockResolvedValue(sub);
    const { result } = renderHook(() => usePush());
    await waitFor(() => expect(result.current.subscribed).toBe(true));
    await act(() => result.current.unsubscribe());
    expect(unregisterPush).toHaveBeenCalledWith('sub-1');
    expect(sub.unsubscribe).toHaveBeenCalled();
    expect(result.current.subscribed).toBe(false);
    expect(localStorage.getItem('khanha_push_subscription')).toBeNull();
  });

  it('unsubscribes the browser even when the server already dropped the row (404)', async () => {
    install('granted');
    localStorage.setItem('khanha_push_subscription', 'sub-of-someone-else');
    serviceWorker.getRegistration.mockResolvedValue(registration);
    pushManager.getSubscription.mockResolvedValue(sub);
    unregisterPush.mockRejectedValue(
      new ApiError(404, 'NOT_FOUND', 'There is no such push subscription.'),
    );
    const { result } = renderHook(() => usePush());
    await waitFor(() => expect(result.current.subscribed).toBe(true));
    await act(() => result.current.unsubscribe());
    expect(sub.unsubscribe).toHaveBeenCalled();
    expect(result.current.subscribed).toBe(false);
    expect(result.current.error).toBeNull();
  });
});

describe('the ask card', () => {
  const ok: AskState = {
    enabled: true,
    supported: true,
    homeScreenFirst: false,
    permission: 'default',
    subscribed: false,
    dismissed: false,
  };

  it('shows only when every condition holds', () => {
    expect(shouldAsk(ok)).toBe(true);
    expect(shouldAsk({ ...ok, enabled: false })).toBe(false);
    expect(shouldAsk({ ...ok, supported: false })).toBe(false);
    expect(shouldAsk({ ...ok, permission: 'denied' })).toBe(false);
    expect(shouldAsk({ ...ok, subscribed: true })).toBe(false);
    expect(shouldAsk({ ...ok, dismissed: true })).toBe(false);
  });

  it('on iOS outside the home screen it explains instead of offering the switch', () => {
    expect(shouldAsk({ ...ok, supported: false, homeScreenFirst: true })).toBe(true);
    expect(shouldAsk({ ...ok, supported: false, homeScreenFirst: true, dismissed: true })).toBe(
      false,
    );
  });

  it('renders the customer and staff copy, and Not now is remembered', async () => {
    install();
    const { rerender } = render(<PushAsk />);
    expect(await screen.findByText("Get a ping when it's ready?")).toBeInTheDocument();
    rerender(<PushAsk variant="staff" />);
    expect(screen.getByText('Alert me to new orders')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument();
    expect(localStorage.getItem('khanha_push_dismissed')).toBe('1');
  });

  it('stays hidden without a configured key', () => {
    install();
    config.current = { push: null, features: { notifications_push: true } };
    render(<PushAsk />);
    expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument();
  });
});

describe('urlBase64ToBytes', () => {
  it('decodes base64url without padding', () => {
    expect([...urlBase64ToBytes('_-8')]).toEqual([255, 239]);
  });
});

// The worker must stay a push-only file: a fetch handler or a cache is how a service worker pins an old app.
describe('public/sw.js', () => {
  const source = readFileSync(join(__dirname, '../../../public/sw.js'), 'utf8');
  it.each([
    /addEventListener\(\s*['"]fetch['"]/,
    /["']fetch["']/,
    /onfetch/,
    /\bcaches\b/,
    /skipWaiting/,
  ])('does not contain %s', (pattern) => {
    expect(source).not.toMatch(pattern);
  });
});

describe('forgetDevicePush', () => {
  it("drops the browser's subscription and the saved id, with no API call", async () => {
    install('granted');
    saveSubscriptionId('sub-1');
    serviceWorker.getRegistration.mockResolvedValue(registration);
    pushManager.getSubscription.mockResolvedValue(sub);
    await forgetDevicePush();
    expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(savedSubscriptionId()).toBeNull();
    expect(unregisterPush).not.toHaveBeenCalled();
  });

  it('never throws, even when the browser refuses', async () => {
    install('granted');
    serviceWorker.getRegistration.mockRejectedValue(new Error('SecurityError'));
    await expect(forgetDevicePush()).resolves.toBeUndefined();
  });
});
