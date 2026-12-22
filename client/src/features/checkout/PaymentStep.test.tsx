import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeOrder } from '../../test/orderFixture';
import type { Checkout, Order } from '../../types/api';

vi.mock('../../lib/supabase', () => ({
  getSupabase: () => Promise.reject(new Error('not in this test')),
  mayHaveSession: () => false,
}));
const confirmPayment = vi.hoisted(() => vi.fn<(id: string) => Promise<Order>>());
const newPaymentSession = vi.hoisted(() => vi.fn<(id: string) => Promise<Checkout>>());
const abandonCheckout = vi.hoisted(() => vi.fn<(id: string) => Promise<Order>>());
vi.mock('../../services/checkout', () => ({ confirmPayment, newPaymentSession, abandonCheckout }));
const leavePage = vi.hoisted(() => vi.fn<(url: string) => void>());
vi.mock('../../lib/leavePage', () => ({ leavePage }));

const { ApiError } = await import('../../services/api');
const { useCheckoutKeyStore } = await import('./checkoutKeyStore');
const { PaymentStep } = await import('./PaymentStep');

const pending = makeOrder({ status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', pickup: null });
const session = (order: Order): Checkout => ({
  order,
  payment: {
    provider: 'fake',
    session: { mode: 'redirect', url: '/api/fake-gateway/g1' },
    expiresAt: '2026-12-02T10:10:00.000Z',
  },
});

function renderStep(onOrder = vi.fn()) {
  render(
    <StrictMode>
      <MemoryRouter initialEntries={['/orders/o1']}>
        <Routes>
          <Route path="/orders/:id" element={<PaymentStep order={pending} onOrder={onOrder} />} />
          <Route path="/cart" element={<p>Cart page</p>} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );
  return onOrder;
}

beforeEach(() => {
  for (const mock of [confirmPayment, newPaymentSession, abandonCheckout, leavePage])
    mock.mockReset();
  useCheckoutKeyStore.getState().reset();
  useCheckoutKeyStore.getState().ensureKey('i1×2');
  useCheckoutKeyStore.getState().setOrder('o1');
});

describe('PaymentStep', () => {
  it('asks the server once on arrival, StrictMode included, and hands back the placed order', async () => {
    const placed = makeOrder({ status: 'PLACED' });
    confirmPayment.mockResolvedValue(placed);
    const onOrder = renderStep();
    expect(screen.getByText('Confirming your payment…')).toBeInTheDocument();
    await waitFor(() => expect(onOrder).toHaveBeenCalledWith(placed));
    expect(confirmPayment).toHaveBeenCalledTimes(1);
    expect(confirmPayment).toHaveBeenCalledWith('o1');
    expect(leavePage).not.toHaveBeenCalled();
  });

  it.each([
    [
      'still pending at the provider',
      () =>
        confirmPayment.mockRejectedValue(new ApiError(409, 'PAYMENT_NOT_COMPLETED', 'Not yet.')),
    ],
    [
      'failed at the provider',
      () =>
        confirmPayment.mockResolvedValue({
          ...pending,
          payment: { state: 'FAILED', provider: 'fake' },
        }),
    ],
  ])(
    'a payment %s offers Try again, which opens a payment page for the same checkout',
    async (_case, answer) => {
      answer();
      newPaymentSession.mockResolvedValue(session(pending));
      renderStep();
      expect(await screen.findByText('Payment not completed')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(leavePage).toHaveBeenCalledWith('/api/fake-gateway/g1'));
      expect(newPaymentSession).toHaveBeenCalledWith('o1');
      // The attempt is the same checkout: its key stays.
      expect(useCheckoutKeyStore.getState().idempotencyKey).not.toBeNull();
    },
  );

  it('a Cashfree session opens through its SDK; a failed load shows the error with a retry', async () => {
    const checkout = vi.fn().mockResolvedValue(undefined);
    confirmPayment.mockRejectedValue(new ApiError(409, 'PAYMENT_NOT_COMPLETED', 'Not yet.'));
    newPaymentSession.mockResolvedValue({
      order: pending,
      payment: {
        provider: 'cashfree',
        session: { mode: 'sdk', provider: 'cashfree', sessionId: 's1', environment: 'sandbox' },
        expiresAt: '2026-12-02T10:10:00.000Z',
      },
    });
    const append = vi.spyOn(document.head, 'appendChild').mockImplementation((node) => {
      queueMicrotask(() => (node as HTMLScriptElement).onerror?.(new Event('error')));
      return node;
    });
    renderStep();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/couldn't open the payment page/)).toBeInTheDocument();
    expect(leavePage).not.toHaveBeenCalled();

    // Retry (confirm again, then Try again): the SDK is there this time.
    append.mockRestore();
    window.Cashfree = () => ({ checkout });
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(checkout).toHaveBeenCalledWith({ paymentSessionId: 's1', redirectTarget: '_self' }),
    );
    delete window.Cashfree;
  });

  it('Cancel lets the checkout go, drops the key and goes back to the cart', async () => {
    confirmPayment.mockRejectedValue(new ApiError(409, 'PAYMENT_NOT_COMPLETED', 'Not yet.'));
    abandonCheckout.mockResolvedValue({ ...pending, status: 'ABANDONED' });
    renderStep();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Cart page')).toBeInTheDocument();
    expect(abandonCheckout).toHaveBeenCalledWith('o1');
    expect(useCheckoutKeyStore.getState().idempotencyKey).toBeNull();
  });

  it('an expired checkout drops the key and offers the cart, which is whole', async () => {
    confirmPayment.mockRejectedValue(new ApiError(409, 'CHECKOUT_EXPIRED', 'Expired.'));
    renderStep();
    expect(await screen.findByText('This checkout has expired.')).toBeInTheDocument();
    expect(useCheckoutKeyStore.getState().idempotencyKey).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to cart' }));
    expect(await screen.findByText('Cart page')).toBeInTheDocument();
  });

  it("an old order's expiry keeps the key of the checkout in progress", async () => {
    useCheckoutKeyStore.getState().setOrder('o2');
    confirmPayment.mockRejectedValue(new ApiError(409, 'CHECKOUT_EXPIRED', 'Expired.'));
    renderStep();
    expect(await screen.findByText('This checkout has expired.')).toBeInTheDocument();
    expect(useCheckoutKeyStore.getState().idempotencyKey).not.toBeNull();
    expect(useCheckoutKeyStore.getState().orderId).toBe('o2');
  });

  it('Back from the page Try again opened frees both buttons again', async () => {
    confirmPayment.mockRejectedValue(new ApiError(409, 'PAYMENT_NOT_COMPLETED', 'Not yet.'));
    newPaymentSession.mockResolvedValue(session(pending));
    renderStep();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(leavePage).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('a check that could not reach the server offers a retry, and never a second payment', async () => {
    confirmPayment
      .mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', 'We could not reach the server.'))
      .mockResolvedValueOnce(makeOrder({ status: 'PLACED' }));
    const onOrder = renderStep();
    expect(await screen.findByText("We couldn't check your payment.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Retry|Try Again/i }));
    await waitFor(() => expect(onOrder).toHaveBeenCalled());
    expect(newPaymentSession).not.toHaveBeenCalled();
  });
});
