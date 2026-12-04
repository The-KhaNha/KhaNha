import { STANDARD_POLICY } from '../test/fixtures';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutQuote, CreateOrderInput, MenuItem, MenuResponse } from '../types/api';

vi.mock('../lib/supabase', () => ({
  getSupabase: () => Promise.reject(new Error('not in this test')),
  mayHaveSession: () => false,
}));
// The real useMenu/useResource run; only the request is faked (pending unless a test answers it).
const fetchMenu = vi.hoisted(() => vi.fn<() => Promise<MenuResponse>>(() => new Promise(() => {})));
vi.mock('../services/stores', () => ({ fetchStoreMenu: fetchMenu }));
const createOrder = vi.hoisted(() => vi.fn<(input: CreateOrderInput) => Promise<unknown>>());
const quoteCheckout = vi.hoisted(() => vi.fn<() => Promise<CheckoutQuote>>());
vi.mock('../services/orders', () => ({ createOrder, quoteCheckout }));
const QUOTE: CheckoutQuote = {
  total: 180,
  etaMinutes: { low: 12, high: 15 },
  cancellationPolicy: STANDARD_POLICY,
};

const { ApiError } = await import('../services/api');
const { useCartStore } = await import('../features/cart/cartStore');
const { useCheckoutDraftStore } = await import('../features/checkout/checkoutDraftStore');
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
