import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutSession } from '../../types/api';

const leavePage = vi.hoisted(() => vi.fn<(url: string) => void>());
vi.mock('../../lib/leavePage', () => ({ leavePage }));

// The module remembers its load, so each test gets a fresh one.
let openPaymentSession: typeof import('./paymentSession').openPaymentSession;

const SDK: CheckoutSession = {
  mode: 'sdk',
  provider: 'cashfree',
  sessionId: 'session_abc',
  environment: 'sandbox',
};

const scripts = () => document.head.querySelectorAll('script[src*="cashfree"]');
const lastScript = () => scripts()[scripts().length - 1] as HTMLScriptElement;

beforeEach(async () => {
  vi.resetModules();
  ({ openPaymentSession } = await import('./paymentSession'));
  leavePage.mockReset();
  document.head.innerHTML = '';
  delete window.Cashfree;
  delete window.Razorpay;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('openPaymentSession', () => {
  it('leaves for a redirect session without loading any SDK', async () => {
    await openPaymentSession({ mode: 'redirect', url: '/api/fake-gateway/g1' });
    expect(leavePage).toHaveBeenCalledWith('/api/fake-gateway/g1');
    expect(scripts()).toHaveLength(0);
  });

  it('loads the SDK once across two calls and hands it the session, mode and _self', async () => {
    const checkout = vi.fn().mockResolvedValue(undefined);
    const cashfree = vi.fn(() => ({ checkout }));
    const first = openPaymentSession(SDK);
    const second = openPaymentSession({ ...SDK, environment: 'production' });
    expect(scripts()).toHaveLength(1);
    expect(lastScript().src).toBe('https://sdk.cashfree.com/js/v3/cashfree.js');
    window.Cashfree = cashfree;
    lastScript().onload?.(new Event('load'));
    await Promise.all([first, second]);
    expect(scripts()).toHaveLength(1);
    expect(cashfree).toHaveBeenNthCalledWith(1, { mode: 'sandbox' });
    expect(cashfree).toHaveBeenNthCalledWith(2, { mode: 'production' });
    expect(checkout).toHaveBeenCalledWith({
      paymentSessionId: 'session_abc',
      redirectTarget: '_self',
    });
    expect(leavePage).not.toHaveBeenCalled();
  });

  it('rejects when the script fails to load, and a later call tries again', async () => {
    const failed = openPaymentSession(SDK);
    lastScript().onerror?.(new Event('error'));
    await expect(failed).rejects.toMatchObject({ code: 'PAYMENT_SDK_UNAVAILABLE' });
    expect(scripts()).toHaveLength(0);

    const retry = openPaymentSession(SDK);
    expect(scripts()).toHaveLength(1);
    window.Cashfree = () => ({ checkout: vi.fn().mockResolvedValue(undefined) });
    lastScript().onload?.(new Event('load'));
    await expect(retry).resolves.toBeUndefined();
  });

  it('rejects when the SDK never answers', async () => {
    vi.useFakeTimers();
    const stalled = openPaymentSession(SDK);
    const assertion = expect(stalled).rejects.toMatchObject({ code: 'PAYMENT_SDK_UNAVAILABLE' });
    await vi.advanceTimersByTimeAsync(60 * 1000);
    await assertion;
    expect(scripts()).toHaveLength(0);
  });

  it('opens a Razorpay order in its popup, and goes to the order page when it is paid or closed', async () => {
    const opened: {
      key: string;
      order_id: string;
      prefill?: { name?: string; contact?: string };
      handler: () => void;
      modal: { ondismiss: () => void };
    }[] = [];
    const open = vi.fn();
    const session: CheckoutSession = {
      mode: 'sdk',
      provider: 'razorpay',
      keyId: 'rzp_test_key',
      orderId: 'order_1',
      returnUrl: '/orders/o1',
      prefill: { name: 'Ann', contact: '+919876543210' },
    };
    const pending = openPaymentSession(session);
    const script = document.head.querySelector('script[src*="razorpay"]') as HTMLScriptElement;
    expect(script.src).toBe('https://checkout.razorpay.com/v1/checkout.js');
    expect(scripts()).toHaveLength(0);
    window.Razorpay = class {
      constructor(options: (typeof opened)[number]) {
        opened.push(options);
      }
      open = open;
    };
    script.onload?.(new Event('load'));
    await pending;
    expect(open).toHaveBeenCalledOnce();
    expect(opened[0]).toMatchObject({
      key: 'rzp_test_key',
      order_id: 'order_1',
      prefill: { name: 'Ann', contact: '+919876543210' },
    });
    expect(leavePage).not.toHaveBeenCalled();
    opened[0]!.handler();
    expect(leavePage).toHaveBeenLastCalledWith('/orders/o1');
    opened[0]!.modal.ondismiss();
    expect(leavePage).toHaveBeenCalledTimes(2);
  });

  it('rejects when the Razorpay script fails to load', async () => {
    const failed = openPaymentSession({
      mode: 'sdk',
      provider: 'razorpay',
      keyId: 'k',
      orderId: 'o',
      returnUrl: '/orders/o',
    });
    (document.head.querySelector('script[src*="razorpay"]') as HTMLScriptElement).onerror?.(
      new Event('error'),
    );
    await expect(failed).rejects.toMatchObject({ code: 'PAYMENT_SDK_UNAVAILABLE' });
  });

  it('opens no Razorpay popup when the page that asked was left while its script loaded', async () => {
    const controller = new AbortController();
    const open = vi.fn();
    const pending = openPaymentSession(
      { mode: 'sdk', provider: 'razorpay', keyId: 'k', orderId: 'o', returnUrl: '/orders/o' },
      controller.signal,
    );
    controller.abort();
    window.Razorpay = class {
      open = open;
    };
    (document.head.querySelector('script[src*="razorpay"]') as HTMLScriptElement).onload?.(
      new Event('load'),
    );
    await expect(pending).resolves.toBeUndefined();
    expect(open).not.toHaveBeenCalled();
  });

  it('rejects when the SDK answers the checkout with an error', async () => {
    const pending = openPaymentSession(SDK);
    window.Cashfree = () => ({
      checkout: vi.fn().mockResolvedValue({ error: { message: 'session expired' } }),
    });
    lastScript().onload?.(new Event('load'));
    await expect(pending).rejects.toMatchObject({ code: 'PAYMENT_SDK_UNAVAILABLE' });
  });

  it('opens nothing when the page that asked was left while the SDK loaded', async () => {
    const controller = new AbortController();
    const checkout = vi.fn().mockResolvedValue(undefined);
    const pending = openPaymentSession(SDK, controller.signal);
    controller.abort();
    window.Cashfree = () => ({ checkout });
    lastScript().onload?.(new Event('load'));
    await expect(pending).resolves.toBeUndefined();
    expect(checkout).not.toHaveBeenCalled();
  });
});
