import { STANDARD_POLICY } from '../test/fixtures';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutQuote, CreateOrderInput, MenuItem, MenuResponse, User } from '../types/api';

// The session's user, read before a verification retry places the order (null = no session).
const sessionUserId = vi.hoisted(() => ({ current: null as string | null }));
vi.mock('../lib/supabase', () => ({
  getSupabase: () =>
    Promise.resolve({
      auth: {
        getSession: () =>
          Promise.resolve({
            data: { session: sessionUserId.current && { user: { id: sessionUserId.current } } },
          }),
      },
    }),
  mayHaveSession: () => false,
}));
// The real useMenu/useResource run; only the request is faked (pending unless a test answers it).
const fetchMenu = vi.hoisted(() => vi.fn<() => Promise<MenuResponse>>(() => new Promise(() => {})));
vi.mock('../services/stores', () => ({ fetchStoreMenu: fetchMenu }));
const createOrder = vi.hoisted(() => vi.fn<(input: CreateOrderInput) => Promise<unknown>>());
const quoteCheckout = vi.hoisted(() => vi.fn<() => Promise<CheckoutQuote>>());
vi.mock('../services/orders', () => ({ createOrder, quoteCheckout }));
// The profile read after an order that may have saved a first phone number.
const fetchMe = vi.hoisted(() => vi.fn<() => Promise<{ user: User }>>());
// The email proof the VERIFICATION_REQUIRED sheet runs (P15 part 06).
const sendEmailCode = vi.hoisted(() => vi.fn<(email: string) => Promise<void>>());
const verifyEmailCode = vi.hoisted(() =>
  vi.fn<(email: string, code: string) => Promise<{ user: User }>>(),
);
vi.mock('../services/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/auth')>()),
  fetchMe,
  sendEmailCode,
  verifyEmailCode,
}));
const QUOTE: CheckoutQuote = {
  total: 180,
  etaMinutes: { low: 12, high: 15 },
  cancellationPolicy: STANDARD_POLICY,
};

const { ApiError } = await import('../services/api');
const { useAuthStore } = await import('../features/auth/authStore');
const { useCartStore } = await import('../features/cart/cartStore');
const { attemptCart, useCheckoutDraftStore } =
  await import('../features/checkout/checkoutDraftStore');
const { CheckoutPage } = await import('./Checkout');

const renderCheckout = () =>
  render(
    <MemoryRouter>
      <CheckoutPage />
    </MemoryRouter>,
  );

/** Rendered and past the quote, so Pay is on (it waits for the wait to be known). */
const renderReady = async () => {
  renderCheckout();
  await screen.findByText(/Ready in ~/);
};

beforeEach(() => {
  fetchMe.mockReset();
  quoteCheckout.mockReset();
  quoteCheckout.mockResolvedValue(QUOTE);
  useCartStore.setState({ storeId: 's1', storeSlug: 'cafe', storeName: 'Cafe' });
});

describe('CheckoutPage when the key already placed a different order', () => {
  beforeEach(() => {
    sessionStorage.clear();
    createOrder.mockReset();
    useCheckoutDraftStore.getState().reset();
    useCheckoutDraftStore.getState().setField('name', 'Ravi');
    useCheckoutDraftStore.getState().setField('phone', '9876543210');
    useCartStore.setState({
      lines: [
        {
          lineKey: 'i1',
          menuItemId: 'i1',
          options: [],
          name: 'Espresso',
          unitPrice: 90,
          imageUrl: null,
          quantity: 1,
          maxQuantity: null,
        },
        {
          lineKey: 'i2',
          menuItemId: 'i2',
          options: [],
          name: 'Cold Coffee',
          unitPrice: 120,
          imageUrl: null,
          quantity: 2,
          maxQuantity: null,
        },
      ],
    });
  });

  it('links to the earlier order, keeps the cart, and pays the next time under a new key', async () => {
    createOrder.mockRejectedValueOnce(
      new ApiError(
        409,
        'IDEMPOTENCY_KEY_REUSED',
        'Your earlier order #1016 already went through. Place the order again to get what is in your cart now.',
        { orderId: 'o-1016', orderNumber: 1016 },
      ),
    );
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));

    expect(await screen.findByText('Your earlier order went through.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View order #1016' })).toHaveAttribute(
      'href',
      '/orders/o-1016',
    );
    // Never shown as paid, and nothing the customer chose is lost.
    expect(screen.queryByText('Order placed')).not.toBeInTheDocument();
    expect(useCartStore.getState().lines).toHaveLength(2);

    createOrder.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(2));
    const [first, second] = createOrder.mock.calls.map(([input]) => input.idempotencyKey);
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
  });
});

describe('CheckoutPage when the server rejects one field', () => {
  beforeEach(() => {
    sessionStorage.clear();
    createOrder.mockReset();
    useCheckoutDraftStore.getState().reset();
    useCheckoutDraftStore.getState().setField('name', 'Ravi');
    useCheckoutDraftStore.getState().setField('phone', '9876543210');
    useCheckoutDraftStore.getState().setField('phone', '98765 43210');
    useCartStore.setState({
      lines: [
        {
          lineKey: 'i1',
          menuItemId: 'i1',
          options: [],
          name: 'Espresso',
          unitPrice: 90,
          imageUrl: null,
          quantity: 1,
          maxQuantity: null,
        },
      ],
    });
  });

  it('shows the message on that field and focuses it, not a banner above Pay', async () => {
    createOrder.mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_ERROR', 'Enter a valid phone number.', {
        field: 'customerPhone',
      }),
    );
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));

    const phone = await screen.findByRole('textbox', { name: /Phone/ });
    await waitFor(() => expect(phone).toHaveFocus());
    expect(phone).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter a valid phone number.')).toBeInTheDocument();
    expect(screen.queryByText("Your order didn't go through.")).not.toBeInTheDocument();
  });

  it('keeps the server message through a blur and drops it once the phone is edited', async () => {
    createOrder.mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_ERROR', 'Enter a valid phone number.', {
        field: 'customerPhone',
      }),
    );
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));

    const phone = await screen.findByRole('textbox', { name: /Phone/ });
    await waitFor(() => expect(phone).toHaveFocus());

    // The value is client-valid; a blur must not remove the line (the layout would shift under a press).
    fireEvent.blur(phone);
    expect(screen.getByText('Enter a valid phone number.')).toBeInTheDocument();

    fireEvent.change(phone, { target: { value: '98765 43211' } });
    expect(screen.queryByText('Enter a valid phone number.')).not.toBeInTheDocument();
  });
});

describe('CheckoutPage when a price changed before the order was placed', () => {
  const menuAt = (price: number): MenuResponse => {
    const espresso: MenuItem = {
      id: 'i1',
      category: 'Coffee',
      name: 'Espresso',
      description: '',
      price,
      imageUrl: '',
      diet: null,
      isAvailable: true,
      isPopular: false,
      sortOrder: 1,
      stockQuantity: null,
    };
    return {
      store: {
        id: 's1',
        slug: 'cafe',
        brand: { id: 'b1', name: 'Cafe', slug: 'cafe' },
        area: null,
        address: null,
        name: 'Cafe',
        tagline: '',
        description: '',
        imageUrl: null,
        isOpen: true,
        openState: 'OPEN',
        nextChangeAt: null,
        openLabel: null,
        prepTimeMinMinutes: 5,
        prepTimeMaxMinutes: 10,
        etaMinutes: { low: 5, high: 10 },
        cancellationPolicy: STANDARD_POLICY,
      },
      popular: [],
      categories: [{ name: 'Coffee', items: [espresso] }],
    };
  };

  // Enter in a field submits the form even while the button is off, so the handler has to refuse it too.
  const submitForm = () => {
    const form = document.querySelector('form');
    if (!form) throw new Error('no form on the page');
    fireEvent.submit(form);
  };

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    createOrder.mockReset();
    fetchMenu.mockReset();
    useCheckoutDraftStore.getState().reset();
    useCheckoutDraftStore.getState().setField('name', 'Ravi');
    useCheckoutDraftStore.getState().setField('phone', '9876543210');
    useCartStore.setState({
      lines: [
        {
          lineKey: 'i1',
          menuItemId: 'i1',
          options: [],
          name: 'Espresso',
          unitPrice: 90,
          imageUrl: null,
          quantity: 2,
          maxQuantity: null,
        },
      ],
    });
  });

  it('shows the server message, reloads the menu and shows the new price before the next Pay', async () => {
    fetchMenu.mockResolvedValueOnce(menuAt(90)).mockResolvedValue(menuAt(100));
    const message = 'The price of Espresso just changed to ₹100. Please review your order.';
    createOrder.mockRejectedValueOnce(new ApiError(409, 'PRICE_CHANGED', message));
    await renderReady();
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: /Place order · ₹180/ }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: /Place order · ₹200/ })).toBeInTheDocument();
    expect(useCartStore.getState().lines[0]?.unitPrice).toBe(100);
  });

  it('keeps Pay off and offers a retry when the reprice reload fails, then shows the new price', async () => {
    fetchMenu
      .mockResolvedValueOnce(menuAt(90))
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'Offline.'))
      .mockResolvedValue(menuAt(100));
    createOrder.mockRejectedValueOnce(
      new ApiError(409, 'PRICE_CHANGED', 'The price of Espresso just changed to ₹100.'),
    );
    await renderReady();
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: /Place order · ₹180/ }));

    expect(
      await screen.findByText(/can't place your order until the new price loads/),
    ).toBeInTheDocument();
    // The stale amount is not on offer, and pressing Pay again does nothing.
    expect(screen.queryByRole('button', { name: /Place order · ₹/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Updating price…' })).toBeDisabled();
    expect(createOrder).toHaveBeenCalledTimes(1);

    // The retry sits in the error card that is scrolled into view, not in a card of its own below it (off screen at
    // 360 px).
    const errorCard = screen.getByText("Your order didn't go through.").closest('[tabindex="-1"]');
    expect(errorCard).not.toBeNull();
    // As a keyboard user does: focus Try Again, then press it. The button is gone while the reload runs, so focus must
    // move back to the card, not fall to the page.
    const tryAgain = within(errorCard as HTMLElement).getByRole('button', { name: 'Try Again' });
    tryAgain.focus();
    fireEvent.click(tryAgain);
    expect(errorCard).toHaveFocus();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Place order · ₹200/ })).toBeEnabled(),
    );
    expect(
      screen.queryByText(/can't place your order until the new price loads/),
    ).not.toBeInTheDocument();
    expect(useCartStore.getState().lines[0]?.unitPrice).toBe(100);
  });

  it('keeps Pay off while the reprice reload is in flight, without blaming the connection', async () => {
    let landMenu: (menu: MenuResponse) => void = () => {};
    fetchMenu.mockResolvedValueOnce(menuAt(90)).mockReturnValueOnce(
      new Promise<MenuResponse>((resolve) => {
        landMenu = resolve;
      }),
    );
    createOrder.mockRejectedValueOnce(
      new ApiError(409, 'PRICE_CHANGED', 'The price of Espresso just changed to ₹100.'),
    );
    await renderReady();
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: /Place order · ₹180/ }));

    const updating = await screen.findByRole('button', { name: 'Updating price…' });
    expect(updating).toBeDisabled();
    // The reload is a network call: Pay shows it is loading, not just greyed out.
    expect(updating).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('The price of Espresso just changed to ₹100.')).toBeInTheDocument();
    expect(screen.queryByText(/can't place your order/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try Again' })).not.toBeInTheDocument();
    submitForm();
    expect(createOrder).toHaveBeenCalledTimes(1);

    landMenu(menuAt(100));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Place order · ₹200/ })).toBeEnabled(),
    );
    expect(screen.getByRole('button', { name: /Place order · ₹200/ })).not.toHaveAttribute(
      'aria-busy',
    );
    expect(screen.queryByText(/can't place your order/)).not.toBeInTheDocument();
    expect(useCartStore.getState().lines[0]?.unitPrice).toBe(100);
  });

  it('brings the card and its retry back when Try Again fails too, and still takes the new price once it lands', async () => {
    const stillOffNotice = /can't place your order until the new price loads/;
    fetchMenu
      .mockResolvedValueOnce(menuAt(90))
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'Offline.'))
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'Still offline.'))
      .mockResolvedValue(menuAt(100));
    createOrder.mockRejectedValueOnce(
      new ApiError(409, 'PRICE_CHANGED', 'The price of Espresso just changed to ₹100.'),
    );
    // jsdom has no layout: record the scroll calls instead.
    const scrollIntoView = vi.fn();
    const originalScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      await renderReady();
      await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
      fireEvent.click(await screen.findByRole('button', { name: /Place order · ₹180/ }));
      expect(await screen.findByText(stillOffNotice)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
      scrollIntoView.mockClear();
      await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(3));
      const retryAgain = await screen.findByRole('button', { name: 'Try Again' });
      // The second failure brings the card back into view: the customer may have scrolled away while it retried.
      expect(scrollIntoView).toHaveBeenCalled();
      expect(screen.getByText(stillOffNotice)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Place order · ₹/ })).not.toBeInTheDocument();
      const updating = screen.getByRole('button', { name: 'Updating price…' });
      expect(updating).toBeDisabled();
      // Failed, not loading: no spinner while the retry waits for the customer.
      expect(updating).not.toHaveAttribute('aria-busy');
      submitForm();
      expect(createOrder).toHaveBeenCalledTimes(1);

      fireEvent.click(retryAgain);
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /Place order · ₹200/ })).toBeEnabled(),
      );
      expect(screen.queryByText(stillOffNotice)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Try Again' })).not.toBeInTheDocument();
      expect(useCartStore.getState().lines[0]?.unitPrice).toBe(100);
      expect(createOrder).toHaveBeenCalledTimes(1);
    } finally {
      Element.prototype.scrollIntoView = originalScroll;
    }
  });

  it('gives any other refusal no retry of its own, even when the menu is not loaded: Pay is the retry', async () => {
    // The menu failed on arrival and nothing is cached: that error must not leak onto this card.
    fetchMenu.mockRejectedValue(new ApiError(0, 'NETWORK_ERROR', 'Offline.'));
    createOrder.mockRejectedValueOnce(
      new ApiError(500, 'INTERNAL_ERROR', 'Something went wrong on our side.'),
    );
    await renderReady();
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /Place order · ₹180/ }));

    expect(await screen.findByText('Something went wrong on our side.')).toBeInTheDocument();
    expect(screen.getByText("Your order didn't go through.")).toBeInTheDocument();
    expect(screen.queryByText(/can't place your order/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try Again' })).not.toBeInTheDocument();
    expect(fetchMenu).toHaveBeenCalledTimes(1);

    createOrder.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: /Place order · ₹180/ }));
    await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(2));
  });

  it("sends the cart's store with the order", async () => {
    fetchMenu.mockResolvedValue(menuAt(90));
    createOrder.mockReturnValueOnce(new Promise(() => {}));
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /Place order · ₹180/ }));
    await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(1));
    expect(createOrder.mock.calls[0]![0]).toMatchObject({ storeId: 's1' });
  });

  it('keeps Pay off for a paused store and says why', async () => {
    const open = menuAt(90);
    fetchMenu.mockResolvedValue({
      ...open,
      store: { ...open.store, openState: 'PAUSED', isOpen: false, openLabel: 'Back in 15 minutes' },
    });
    await renderReady();
    expect(await screen.findByText('Back in 15 minutes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place order · ₹180/ })).toBeDisabled();
  });

  it('keeps the cart and shows the reason when the store closed meanwhile', async () => {
    fetchMenu.mockResolvedValue(menuAt(90));
    const message = 'Cafe opens tomorrow at 9:00 AM.';
    createOrder.mockRejectedValueOnce(new ApiError(400, 'STORE_CLOSED', message));
    await renderReady();
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /Place order · ₹180/ }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(useCartStore.getState().lines).toHaveLength(1);
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(2));
  });

  it('flags the line whose options were refused (MODIFIER_INVALID) and keeps Pay off until it is fixed', async () => {
    const withGroups = (shotOn: boolean): MenuResponse => {
      const menu = menuAt(90);
      menu.categories[0]!.items[0]!.modifierGroupIds = ['size', 'extras'];
      menu.modifierGroups = {
        size: {
          id: 'size',
          name: 'Size',
          minSelect: 1,
          maxSelect: 1,
          options: [
            { id: 'reg', name: 'Regular', priceDelta: 0, isDefault: true, isAvailable: true },
            { id: 'lg', name: 'Large', priceDelta: 30, isDefault: false, isAvailable: true },
          ],
        },
        extras: {
          id: 'extras',
          name: 'Extras',
          minSelect: 0,
          maxSelect: 2,
          options: [
            { id: 'shot', name: 'Shot', priceDelta: 20, isDefault: false, isAvailable: shotOn },
          ],
        },
      };
      return menu;
    };
    const option = (id: string, groupName: string, name: string, priceDelta: number) => ({
      id,
      groupName,
      name,
      priceDelta,
    });
    useCartStore.setState({
      lines: [
        {
          lineKey: 'i1:lg,shot',
          menuItemId: 'i1',
          options: [option('lg', 'Size', 'Large', 30), option('shot', 'Extras', 'Shot', 20)],
          name: 'Espresso',
          unitPrice: 140,
          imageUrl: null,
          quantity: 1,
          maxQuantity: null,
        },
        {
          lineKey: 'i1:reg',
          menuItemId: 'i1',
          options: [option('reg', 'Size', 'Regular', 0)],
          name: 'Espresso',
          unitPrice: 90,
          imageUrl: null,
          quantity: 1,
          maxQuantity: null,
        },
      ],
    });
    fetchMenu.mockResolvedValueOnce(withGroups(true)).mockResolvedValue(withGroups(false));
    createOrder.mockRejectedValueOnce(
      new ApiError(
        400,
        'MODIFIER_INVALID',
        "The Extras chosen for Espresso can't be ordered. Please choose again.",
        {
          menuItemId: 'i1',
        },
      ),
    );
    await renderReady();
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: /Place order · ₹230/ }));
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(2));

    // The line with the Shot is the one flagged, not the other Espresso, and Pay is off: no second refused order.
    await waitFor(() => expect(document.querySelectorAll('[data-flagged]')).toHaveLength(1));
    expect(document.querySelector('[data-flagged]')).toHaveTextContent('Shot');
    expect(screen.getByRole('button', { name: /Place order · ₹/ })).toBeDisabled();
    submitForm();
    expect(createOrder).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Fix cart' }));
    expect(useCartStore.getState().lines.map((l) => l.lineKey)).toEqual(['i1:reg']);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Place order · ₹90/ })).toBeEnabled(),
    );
  });
});

describe('CheckoutPage wait quote', () => {
  beforeEach(() => {
    sessionStorage.clear();
    useCheckoutDraftStore.getState().reset();
    useCartStore.setState({
      lines: [
        {
          lineKey: 'i1',
          menuItemId: 'i1',
          options: [],
          name: 'Espresso',
          unitPrice: 90,
          imageUrl: null,
          quantity: 2,
          maxQuantity: null,
        },
      ],
    });
  });

  it('shows a skeleton and keeps Pay off until the quote is in, then shows the wait', async () => {
    let answer: (q: CheckoutQuote) => void = () => {};
    quoteCheckout.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    renderCheckout();
    expect(screen.queryByText(/Ready in ~/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place order · ₹180/ })).toBeDisabled();
    answer(QUOTE);
    expect(await screen.findByText('Ready in ~12–15 min')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place order · ₹180/ })).toBeEnabled();
    expect(quoteCheckout).toHaveBeenCalledTimes(1);
  });

  it("reloads the menu when the quote refuses a line's options, so the line is flagged without a Pay", async () => {
    fetchMenu.mockClear();
    quoteCheckout.mockRejectedValueOnce(
      new ApiError(
        400,
        'MODIFIER_INVALID',
        "The Extras chosen can't be ordered. Please choose again.",
        {
          menuItemId: 'i1',
        },
      ),
    );
    renderCheckout();
    expect(await screen.findByText("We couldn't check the wait.")).toBeInTheDocument();
    // The first load, then the reload the refusal asked for: retrying the same options would only be refused again.
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(2));
    expect(createOrder).not.toHaveBeenCalled();
  });

  it('lets Pay go ahead when the API has no quote route (404, mid-deploy)', async () => {
    quoteCheckout.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'No route matches.'));
    renderCheckout();
    expect(await screen.findByText("We couldn't check the wait.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place order · ₹180/ })).toBeEnabled();
  });

  it('offers a retry when the quote fails, and Pay stays off until it succeeds', async () => {
    quoteCheckout.mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'Offline.'));
    renderCheckout();
    expect(await screen.findByText("We couldn't check the wait.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place order · ₹180/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(await screen.findByText('Ready in ~12–15 min')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place order · ₹180/ })).toBeEnabled();
  });

  it('offers a menu retry when the quote says PRICE_CHANGED and the reload fails, with no Pay error', async () => {
    fetchMenu.mockReset();
    fetchMenu.mockRejectedValue(new ApiError(0, 'NETWORK_ERROR', 'Offline.'));
    quoteCheckout.mockRejectedValueOnce(
      new ApiError(409, 'PRICE_CHANGED', 'The price of Espresso just changed to ₹100.'),
    );
    renderCheckout();
    expect(await screen.findByText("We couldn't load the new prices.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Updating price/ })).toBeDisabled();
    const calls = fetchMenu.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    await waitFor(() => expect(fetchMenu.mock.calls.length).toBeGreaterThan(calls));
  });

  it('asks again when the cart changes', async () => {
    renderCheckout();
    await screen.findByText(/Ready in ~/);
    useCartStore.setState((s) => ({ lines: s.lines.map((l) => ({ ...l, quantity: 3 })) }));
    await waitFor(() => expect(quoteCheckout).toHaveBeenCalledTimes(2));
    expect(quoteCheckout.mock.calls.length).toBe(2);
  });
});

// No money is taken online (docs/ARCHITECTURE.md "Paying at the counter"): saying "Pay" or "Paid" told customers
// they had already paid, and staff at the counter then had to argue the point.
describe('CheckoutPage payment wording', () => {
  beforeEach(() => {
    sessionStorage.clear();
    useCheckoutDraftStore.getState().reset();
    useCartStore.setState({
      lines: [
        {
          lineKey: 'i1',
          menuItemId: 'i1',
          options: [],
          name: 'Espresso',
          unitPrice: 90,
          imageUrl: null,
          quantity: 2,
          maxQuantity: null,
        },
      ],
    });
  });

  it('places the order and says the customer pays at the counter, never that it is paid or simulated', async () => {
    await renderReady();
    expect(screen.getByRole('button', { name: 'Place order · ₹180' })).toBeEnabled();
    expect(screen.getByText('You pay at the counter when you collect.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pay\b/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/simulated/i)).not.toBeInTheDocument();
  });
});

const ESPRESSO_LINE = {
  lineKey: 'i1',
  menuItemId: 'i1',
  options: [],
  name: 'Espresso',
  unitPrice: 90,
  imageUrl: null,
  quantity: 2,
  maxQuantity: null,
};

describe('CheckoutPage once the order is placed', () => {
  beforeEach(() => {
    sessionStorage.clear();
    createOrder.mockReset();
    useCheckoutDraftStore.getState().reset();
    useCheckoutDraftStore.getState().setField('name', 'Ravi');
    useCheckoutDraftStore.getState().setField('phone', '9876543210');
    useCartStore.setState({ lines: [ESPRESSO_LINE] });
    window.history.replaceState(null, '', '/checkout');
  });
  afterEach(() => window.history.replaceState(null, '', '/'));

  // A reload between emptying the cart and leaving checkout showed "Your cart is empty" with no word of the order
  // (the 2026-12-04 audit, F1): the address must already be the order's when the cart empties.
  it('is on the order page by the time the cart empties, so a reload lands on the order', async () => {
    createOrder.mockResolvedValueOnce({ id: 'o1', orderNumber: 1001 });
    let pathWhenEmptied: string | null = null;
    const stop = useCartStore.subscribe((state) => {
      if (state.lines.length === 0 && pathWhenEmptied === null)
        pathWhenEmptied = window.location.pathname;
    });
    render(
      <BrowserRouter>
        <Routes>
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/orders/:id/success" element={<p>Order page</p>} />
        </Routes>
      </BrowserRouter>,
    );
    await screen.findByText(/Ready in ~/);
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));

    expect(await screen.findByText('Order page')).toBeInTheDocument();
    stop();
    expect(pathWhenEmptied).toBe('/orders/o1/success');
    expect(useCheckoutDraftStore.getState().idempotencyKey).toBeNull();
  });
});

describe('CheckoutPage and the phone number', () => {
  const account = (phone: string | null): User => ({
    id: 'u1',
    name: 'Ravi',
    email: 'ravi@example.com',
    emailVerified: true,
    phone,
    role: 'CUSTOMER',
    createdAt: '2026-11-01T00:00:00Z',
    memberships: [],
    ownedBrands: [],
  });
  const real = useAuthStore.getState();

  beforeEach(() => {
    sessionStorage.clear();
    createOrder.mockReset();
    createOrder.mockResolvedValue({ id: 'o1' });
    useCheckoutDraftStore.getState().reset();
    useCartStore.setState({
      lines: [
        {
          lineKey: 'i1',
          menuItemId: 'i1',
          options: [],
          name: 'Espresso',
          unitPrice: 90,
          imageUrl: null,
          quantity: 1,
          maxQuantity: null,
        },
      ],
    });
  });
  afterEach(() => useAuthStore.setState(real, true));

  it('asks an account without one, focuses the field, and keeps the number the order saved', async () => {
    useAuthStore.setState({ user: account(null) });
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    expect(screen.getByText('Please enter your phone number.')).toBeInTheDocument();
    expect(screen.getByLabelText('Phone')).toHaveFocus();
    expect(createOrder).not.toHaveBeenCalled();

    // The server normalised what was typed; the store shows its answer.
    fetchMe.mockResolvedValue({ user: account('+919876543210') });
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '98765 43210' } });
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    await waitFor(() => expect(useAuthStore.getState().user?.phone).toBe('+919876543210'));
    expect(createOrder.mock.calls[0]?.[0].customerPhone).toBe('98765 43210');
  });

  it('does not show the typed number when the profile save failed on the server', async () => {
    useAuthStore.setState({ user: account(null) });
    // The order went through, but /auth/me still has no phone.
    fetchMe.mockResolvedValue({ user: account(null) });
    await renderReady();
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '98765 43210' } });
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    await waitFor(() => expect(fetchMe).toHaveBeenCalledOnce());
    await waitFor(() => expect(useCartStore.getState().lines).toHaveLength(0));
    expect(useAuthStore.getState().user?.phone).toBeNull();
  });

  it('stays signed in and succeeds when the profile read fails', async () => {
    useAuthStore.setState({ user: account(null), token: 't' });
    fetchMe.mockRejectedValue(new ApiError(0, 'NETWORK_ERROR', 'Offline.'));
    await renderReady();
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '98765 43210' } });
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    await waitFor(() => expect(fetchMe).toHaveBeenCalledOnce());
    await waitFor(() => expect(useCartStore.getState().lines).toHaveLength(0));
    expect(useAuthStore.getState().token).toBe('t');
  });

  it('orders with the number the profile has, asking for nothing', async () => {
    useAuthStore.setState({ user: account('9876543210') });
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    await waitFor(() => expect(createOrder).toHaveBeenCalledOnce());
    expect(createOrder.mock.calls[0]?.[0].customerPhone).toBe('9876543210');
    await waitFor(() => expect(useCartStore.getState().lines).toHaveLength(0));
    expect(fetchMe).not.toHaveBeenCalled();
  });
});

describe('CheckoutPage with a Pay whose answer never came', () => {
  beforeEach(() => {
    sessionStorage.clear();
    // No menu at all (an earlier test's persisted menu would re-sync the line's stock).
    localStorage.clear();
    fetchMenu.mockReset();
    fetchMenu.mockReturnValue(new Promise(() => {}));
    createOrder.mockReset();
    useCheckoutDraftStore.getState().reset();
    useCheckoutDraftStore.getState().setField('name', 'Ravi');
    useCheckoutDraftStore.getState().setField('phone', '9876543210');
  });

  // The lost attempt may have taken the last stock, so the refreshed menu shows the line sold out. Pay must still send
  // the same key: the server answers with the order it placed (the 2026-12-04 audit's sold-out retry gap).
  it('lets Pay retry the same key even when the line now reads sold out', async () => {
    useCartStore.setState({ lines: [{ ...ESPRESSO_LINE, maxQuantity: 0 }] });
    const key = useCheckoutDraftStore
      .getState()
      .ensureKey(attemptCart(useCartStore.getState().lines));
    createOrder.mockReturnValueOnce(new Promise(() => {}));
    await renderReady();

    const pay = screen.getByRole('button', { name: /Place order/ });
    expect(pay).toBeEnabled();
    fireEvent.click(pay);
    await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(1));
    expect(createOrder.mock.calls[0]?.[0].idempotencyKey).toBe(key);
  });

  it('keeps Pay off for a sold-out line when no earlier Pay is unanswered', async () => {
    useCartStore.setState({ lines: [{ ...ESPRESSO_LINE, maxQuantity: 0 }] });
    await renderReady();
    expect(screen.getByRole('button', { name: /Place order/ })).toBeDisabled();
  });

  // The duplicate-order path code review found (2026-12-09): the first Pay placed the order but its answer was lost, a
  // quick second tap was refused by the rate limiter before the server looked at the key, and dropping the key there
  // let the third Pay place a second order. A refusal before the replay check proves nothing about the key.
  it('keeps the key through a refusal given before the replay check, so a later Pay can only replay', async () => {
    useCartStore.setState({ lines: [ESPRESSO_LINE] });
    createOrder
      .mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', 'We could not reach the server.'))
      .mockRejectedValueOnce(new ApiError(429, 'RATE_LIMITED', 'Too many requests.'))
      .mockReturnValueOnce(new Promise(() => {}));
    await renderReady();

    for (const calls of [1, 2]) {
      fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
      await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(calls));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /Place order/ })).toBeEnabled(),
      );
    }
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(3));
    const keys = createOrder.mock.calls.map(([input]) => input.idempotencyKey);
    expect(new Set(keys).size).toBe(1);
  });

  // Only a refusal the server gives after its replay check (server order.service createOrder) proves the key placed
  // nothing. Every other answer leaves an order possibly placed under it.
  it.each([
    { status: 0, code: 'UNREACHABLE', kept: true },
    { status: 500, code: 'INTERNAL', kept: true },
    { status: 503, code: 'UPSTREAM_UNAVAILABLE', kept: true },
    { status: 400, code: 'VALIDATION_ERROR', kept: true },
    { status: 401, code: 'UNAUTHORIZED', kept: true },
    { status: 426, code: 'CLIENT_OUTDATED', kept: true },
    { status: 429, code: 'RATE_LIMITED', kept: true },
    { status: 409, code: 'INSUFFICIENT_STOCK', kept: false },
    // Also given before the replay check (priceLines), so it proves nothing (code review, 2026-12-14).
    { status: 409, code: 'ITEM_UNAVAILABLE', kept: true },
    { status: 409, code: 'IDEMPOTENCY_KEY_REUSED', kept: false },
  ])('a $status $code answer keeps the key: $kept', async ({ status, code, kept }) => {
    useCartStore.setState({ lines: [ESPRESSO_LINE] });
    createOrder.mockRejectedValueOnce(new ApiError(status, code, 'Not now.'));
    await renderReady();

    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(1));
    const sent = createOrder.mock.calls[0]?.[0].idempotencyKey;
    await waitFor(() =>
      expect(useCheckoutDraftStore.getState().idempotencyKey).toBe(kept ? sent : null),
    );
  });

  // The key outlives an ITEM_UNAVAILABLE refusal, but the stock exemption must not hide the line it names: the customer
  // sees it flagged and Pay stays off until the cart changes (code review, 2026-12-14).
  it('flags the line an ITEM_UNAVAILABLE refusal names, and keeps Pay off, while keeping the key', async () => {
    useCartStore.setState({ lines: [ESPRESSO_LINE] });
    createOrder.mockRejectedValueOnce(
      new ApiError(409, 'ITEM_UNAVAILABLE', 'Espresso is not available.', {
        menuItemId: ESPRESSO_LINE.menuItemId,
      }),
    );
    await renderReady();

    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    await waitFor(() => expect(screen.getByText('Sold out')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Place order/ })).toBeDisabled();
    expect(useCheckoutDraftStore.getState().idempotencyKey).toBe(
      createOrder.mock.calls[0]?.[0].idempotencyKey,
    );
  });

  // The exemption is for the cart the lost Pay sent: an item added since is not excused (code review, 2026-12-09).
  it('flags a sold-out item added after the unanswered Pay, and keeps Pay off', async () => {
    useCartStore.setState({ lines: [ESPRESSO_LINE] });
    useCheckoutDraftStore.getState().ensureKey(attemptCart(useCartStore.getState().lines));
    useCartStore.setState({
      lines: [
        ESPRESSO_LINE,
        { ...ESPRESSO_LINE, lineKey: 'i2', menuItemId: 'i2', name: 'Cold Coffee', maxQuantity: 0 },
      ],
    });
    await renderReady();

    expect(screen.getByRole('button', { name: /Place order/ })).toBeDisabled();
    expect(screen.getByText('Sold out')).toBeInTheDocument();
  });

  // lineProblem reports sold-out before stale options, so a line with both once slipped past the "choose again" block.
  it('keeps Pay off for a line that is both sold out and has stale options', async () => {
    useCartStore.setState({ lines: [{ ...ESPRESSO_LINE, maxQuantity: 0, optionsStale: true }] });
    useCheckoutDraftStore.getState().ensureKey(attemptCart(useCartStore.getState().lines));
    await renderReady();

    expect(screen.getByRole('button', { name: /Place order/ })).toBeDisabled();
  });

  // Stock cannot excuse a retry, but a line whose options changed would be refused again whatever key it goes under.
  it('still flags a line to choose again, and keeps Pay off, while a Pay is unanswered', async () => {
    useCartStore.setState({
      lines: [
        { ...ESPRESSO_LINE, optionsStale: true },
        { ...ESPRESSO_LINE, lineKey: 'i2', menuItemId: 'i2', name: 'Cold Coffee', maxQuantity: 0 },
      ],
    });
    useCheckoutDraftStore.getState().ensureKey(attemptCart(useCartStore.getState().lines));
    await renderReady();

    expect(screen.getByRole('button', { name: /Place order/ })).toBeDisabled();
    expect(screen.getByText('Choose again')).toBeInTheDocument();
    // The stock problem is the one the retry is allowed past: not flagged.
    expect(screen.queryByText('Sold out')).not.toBeInTheDocument();
    expect(document.querySelectorAll('[data-flagged]')).toHaveLength(1);
  });

  // The retry that gets through leaves a sold-out line in the receipt: no "Sold out" on what was just paid for.
  it('shows no problem on the lines of an order just placed', async () => {
    useCartStore.setState({ lines: [{ ...ESPRESSO_LINE, maxQuantity: 0 }] });
    useCheckoutDraftStore.getState().ensureKey(attemptCart(useCartStore.getState().lines));
    createOrder.mockResolvedValueOnce({ id: 'o1', orderNumber: 1001 });
    await renderReady();

    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    expect(await screen.findByRole('button', { name: 'Order placed' })).toBeInTheDocument();
    expect(useCartStore.getState().lines).toHaveLength(0);
    expect(screen.getByText(/Espresso/)).toBeInTheDocument();
    expect(screen.queryByText('Sold out')).not.toBeInTheDocument();
    expect(document.querySelector('[data-flagged]')).toBeNull();
  });
});

describe('CheckoutPage when ordering needs a verified email', () => {
  const account = (emailVerified: boolean): User => ({
    id: 'u1',
    name: 'Ravi',
    email: 'ravi@example.com',
    emailVerified,
    phone: '9876543210',
    role: 'CUSTOMER',
    createdAt: '2026-11-01T00:00:00Z',
    memberships: [],
    ownedBrands: [],
  });

  beforeEach(() => {
    sessionStorage.clear();
    createOrder.mockReset();
    sessionUserId.current = 'u1';
    sendEmailCode.mockReset();
    sendEmailCode.mockResolvedValue(undefined);
    verifyEmailCode.mockReset();
    useCheckoutDraftStore.getState().reset();
    useCheckoutDraftStore.getState().setField('name', 'Ravi');
    useCheckoutDraftStore.getState().setField('phone', '9876543210');
    useAuthStore.setState({ user: account(false), token: 't' });
    useCartStore.setState({
      lines: [
        {
          lineKey: 'i1',
          menuItemId: 'i1',
          options: [],
          name: 'Espresso',
          unitPrice: 90,
          imageUrl: null,
          quantity: 1,
          maxQuantity: null,
        },
      ],
    });
  });

  it('opens the verify sheet, then places the same order again under the same key', async () => {
    createOrder.mockRejectedValueOnce(
      new ApiError(403, 'VERIFICATION_REQUIRED', 'Please verify your email before ordering.', {
        kind: 'verification',
        email: true,
        phone: false,
      }),
    );
    createOrder.mockReturnValueOnce(new Promise(() => {}));
    verifyEmailCode.mockResolvedValue({ user: account(true) });
    // The sheet reads the profile again after the proof; that read is what the store keeps.
    fetchMe.mockResolvedValue({ user: account(true) });
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));

    const sheet = await screen.findByRole('dialog', { name: 'Verify your email to order' });
    expect(sendEmailCode).toHaveBeenCalledWith('ravi@example.com');
    // The refusal is the sheet, not an error card; the cart is kept.
    expect(screen.queryByText("Your order didn't go through.")).not.toBeInTheDocument();
    expect(useCartStore.getState().lines).toHaveLength(1);

    fireEvent.change(within(sheet).getByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verify' }));

    await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(2));
    const [first, second] = createOrder.mock.calls.map(([input]) => input.idempotencyKey);
    expect(second).toBe(first);
    expect(useAuthStore.getState().user?.emailVerified).toBe(true);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not place the order when another tab signed in a different account', async () => {
    createOrder.mockRejectedValueOnce(
      new ApiError(403, 'VERIFICATION_REQUIRED', 'Please verify your email before ordering.', {
        kind: 'verification',
        email: true,
        phone: false,
      }),
    );
    verifyEmailCode.mockResolvedValue({ user: account(true) });
    fetchMe.mockResolvedValue({ user: account(true) });
    sessionUserId.current = 'someone-else';
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Verify your email to order' });
    fireEvent.change(within(sheet).getByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verify' }));

    expect(await screen.findByText(/signed in as someone else/)).toBeInTheDocument();
    expect(createOrder).toHaveBeenCalledTimes(1);
  });

  it('shows a phone-only refusal as a plain error (its sheet is a later part)', async () => {
    createOrder.mockRejectedValueOnce(
      new ApiError(
        403,
        'VERIFICATION_REQUIRED',
        'Please verify your phone number before ordering.',
        {
          kind: 'verification',
          email: false,
          phone: true,
        },
      ),
    );
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /Place order/ }));
    expect(
      await screen.findByText('Please verify your phone number before ordering.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
