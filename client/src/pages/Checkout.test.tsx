import { STANDARD_POLICY } from '../test/fixtures';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutQuote, CheckoutInput, MenuItem, MenuResponse, User } from '../types/api';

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
const createCheckout = vi.hoisted(() => vi.fn<(input: CheckoutInput) => Promise<unknown>>());
const quoteCheckout = vi.hoisted(() =>
  vi.fn<(input: Partial<CheckoutInput>) => Promise<CheckoutQuote>>(),
);
vi.mock('../services/checkout', () => ({ createCheckout }));
vi.mock('../services/orders', () => ({ quoteCheckout }));
// The browser's navigation to the payment page: jsdom cannot leave the page.
const leavePage = vi.hoisted(() => vi.fn<(url: string) => void>());
vi.mock('../lib/leavePage', () => ({ leavePage }));
// The profile read after a checkout that may have saved a first phone number.
const fetchMe = vi.hoisted(() => vi.fn<() => Promise<{ user: User }>>());
// The email proof the VERIFICATION_REQUIRED sheet runs (P15 part 06).
const sendEmailCode = vi.hoisted(() => vi.fn<(email: string) => Promise<void>>());
const verifyEmailCode = vi.hoisted(() =>
  vi.fn<(email: string, code: string) => Promise<{ user: User }>>(),
);
// The phone proof the same refusal runs for a number (P15 part 08).
const requestPhoneChange = vi.hoisted(() => vi.fn<(phone: string) => Promise<void>>());
const confirmPhoneChange = vi.hoisted(() =>
  vi.fn<(phone: string, code: string) => Promise<void>>(),
);
vi.mock('../services/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/auth')>()),
  fetchMe,
  sendEmailCode,
  verifyEmailCode,
  requestPhoneChange,
  confirmPhoneChange,
}));
const QUOTE: CheckoutQuote = {
  preorder: null,
  total: 180,
  etaMinutes: { low: 12, high: 15 },
  cancellationPolicy: STANDARD_POLICY,
};

const { ApiError } = await import('../services/api');
const { useAuthStore } = await import('../features/auth/authStore');
const { useCartStore } = await import('../features/cart/cartStore');
const { useCheckoutDraftStore } = await import('../features/checkout/checkoutDraftStore');
const { attemptCart, useCheckoutKeyStore } = await import('../features/checkout/checkoutKeyStore');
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
  useCartStore.setState({ storeId: 's1', storeSlug: 'cafe', storeName: 'Cafe', run: null });
});

describe('CheckoutPage when the key already placed a different order', () => {
  beforeEach(() => {
    sessionStorage.clear();
    createCheckout.mockReset();
    useCheckoutDraftStore.getState().reset();
    useCheckoutKeyStore.getState().reset();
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
    createCheckout.mockRejectedValueOnce(
      new ApiError(
        409,
        'IDEMPOTENCY_KEY_REUSED',
        'Your earlier order #1016 already went through. Place the order again to get what is in your cart now.',
        { orderId: 'o-1016', orderNumber: 1016 },
      ),
    );
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));

    expect(await screen.findByText('Your earlier order went through.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View order #1016' })).toHaveAttribute(
      'href',
      '/orders/o-1016',
    );
    // Never shown as paid, and nothing the customer chose is lost.
    expect(screen.queryByText('Order placed')).not.toBeInTheDocument();
    expect(useCartStore.getState().lines).toHaveLength(2);

    createCheckout.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(2));
    const [first, second] = createCheckout.mock.calls.map(([input]) => input.idempotencyKey);
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
  });
});

describe('CheckoutPage when the server rejects one field', () => {
  beforeEach(() => {
    sessionStorage.clear();
    createCheckout.mockReset();
    useCheckoutDraftStore.getState().reset();
    useCheckoutKeyStore.getState().reset();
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
    createCheckout.mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_ERROR', 'Enter a valid phone number.', {
        field: 'customerPhone',
      }),
    );
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));

    const phone = await screen.findByRole('textbox', { name: /Phone/ });
    await waitFor(() => expect(phone).toHaveFocus());
    expect(phone).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter a valid phone number.')).toBeInTheDocument();
    expect(screen.queryByText("Your order didn't go through.")).not.toBeInTheDocument();
  });

  it('keeps the server message through a blur and drops it once the phone is edited', async () => {
    createCheckout.mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_ERROR', 'Enter a valid phone number.', {
        field: 'customerPhone',
      }),
    );
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));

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
      preorder: null,
      likedPercent: null,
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
        allowOrderNotes: true,
        timezone: 'Asia/Kolkata',
        rating: null,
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
        pickupWindowMinutes: 30,
        cancellationPolicy: STANDARD_POLICY,
        whatsapp: null,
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
    createCheckout.mockReset();
    fetchMenu.mockReset();
    useCheckoutDraftStore.getState().reset();
    useCheckoutKeyStore.getState().reset();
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

  it("tells the customer how long a ready order waits, from the store's pickup window (P5.9)", async () => {
    const menu = menuAt(90);
    fetchMenu.mockResolvedValue({ ...menu, store: { ...menu.store, pickupWindowMinutes: 45 } });
    await renderReady();
    expect(
      await screen.findByText('Collect within 45 minutes of it being ready'),
    ).toBeInTheDocument();
  });

  it('says nothing of a window when an older API sends none, and still shows the wait', async () => {
    const menu = menuAt(90);
    const { pickupWindowMinutes: _dropped, ...older } = menu.store;
    fetchMenu.mockResolvedValue({ ...menu, store: older as typeof menu.store });
    await renderReady();
    expect(await screen.findByText(/^Ready in /)).toBeInTheDocument();
    expect(screen.queryByText(/Collect within/)).not.toBeInTheDocument();
  });

  it('shows the server message, reloads the menu and shows the new price before the next Pay', async () => {
    fetchMenu.mockResolvedValueOnce(menuAt(90)).mockResolvedValue(menuAt(100));
    const message = 'The price of Espresso just changed to ₹100. Please review your order.';
    createCheckout.mockRejectedValueOnce(new ApiError(409, 'PRICE_CHANGED', message));
    await renderReady();
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: /Pay · ₹180/ }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: /Pay · ₹200/ })).toBeInTheDocument();
    expect(useCartStore.getState().lines[0]?.unitPrice).toBe(100);
  });

  it('keeps Pay off and offers a retry when the reprice reload fails, then shows the new price', async () => {
    fetchMenu
      .mockResolvedValueOnce(menuAt(90))
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'Offline.'))
      .mockResolvedValue(menuAt(100));
    createCheckout.mockRejectedValueOnce(
      new ApiError(409, 'PRICE_CHANGED', 'The price of Espresso just changed to ₹100.'),
    );
    await renderReady();
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: /Pay · ₹180/ }));

    expect(
      await screen.findByText(/can't place your order until the new price loads/),
    ).toBeInTheDocument();
    // The stale amount is not on offer, and pressing Pay again does nothing.
    expect(screen.queryByRole('button', { name: /Pay · ₹/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Updating price…' })).toBeDisabled();
    expect(createCheckout).toHaveBeenCalledTimes(1);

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
    await waitFor(() => expect(screen.getByRole('button', { name: /Pay · ₹200/ })).toBeEnabled());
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
    createCheckout.mockRejectedValueOnce(
      new ApiError(409, 'PRICE_CHANGED', 'The price of Espresso just changed to ₹100.'),
    );
    await renderReady();
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: /Pay · ₹180/ }));

    const updating = await screen.findByRole('button', { name: 'Updating price…' });
    expect(updating).toBeDisabled();
    // The reload is a network call: Pay shows it is loading, not just greyed out.
    expect(updating).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('The price of Espresso just changed to ₹100.')).toBeInTheDocument();
    expect(screen.queryByText(/can't place your order/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try Again' })).not.toBeInTheDocument();
    submitForm();
    expect(createCheckout).toHaveBeenCalledTimes(1);

    landMenu(menuAt(100));
    await waitFor(() => expect(screen.getByRole('button', { name: /Pay · ₹200/ })).toBeEnabled());
    expect(screen.getByRole('button', { name: /Pay · ₹200/ })).not.toHaveAttribute('aria-busy');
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
    createCheckout.mockRejectedValueOnce(
      new ApiError(409, 'PRICE_CHANGED', 'The price of Espresso just changed to ₹100.'),
    );
    // jsdom has no layout: record the scroll calls instead.
    const scrollIntoView = vi.fn();
    const originalScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      await renderReady();
      await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
      fireEvent.click(await screen.findByRole('button', { name: /Pay · ₹180/ }));
      expect(await screen.findByText(stillOffNotice)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
      scrollIntoView.mockClear();
      await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(3));
      const retryAgain = await screen.findByRole('button', { name: 'Try Again' });
      // The second failure brings the card back into view: the customer may have scrolled away while it retried.
      expect(scrollIntoView).toHaveBeenCalled();
      expect(screen.getByText(stillOffNotice)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Pay · ₹/ })).not.toBeInTheDocument();
      const updating = screen.getByRole('button', { name: 'Updating price…' });
      expect(updating).toBeDisabled();
      // Failed, not loading: no spinner while the retry waits for the customer.
      expect(updating).not.toHaveAttribute('aria-busy');
      submitForm();
      expect(createCheckout).toHaveBeenCalledTimes(1);

      fireEvent.click(retryAgain);
      await waitFor(() => expect(screen.getByRole('button', { name: /Pay · ₹200/ })).toBeEnabled());
      expect(screen.queryByText(stillOffNotice)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Try Again' })).not.toBeInTheDocument();
      expect(useCartStore.getState().lines[0]?.unitPrice).toBe(100);
      expect(createCheckout).toHaveBeenCalledTimes(1);
    } finally {
      Element.prototype.scrollIntoView = originalScroll;
    }
  });

  it('gives any other refusal no retry of its own, even when the menu is not loaded: Pay is the retry', async () => {
    // The menu failed on arrival and nothing is cached: that error must not leak onto this card.
    fetchMenu.mockRejectedValue(new ApiError(0, 'NETWORK_ERROR', 'Offline.'));
    createCheckout.mockRejectedValueOnce(
      new ApiError(500, 'INTERNAL_ERROR', 'Something went wrong on our side.'),
    );
    await renderReady();
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /Pay · ₹180/ }));

    expect(await screen.findByText('Something went wrong on our side.')).toBeInTheDocument();
    expect(screen.getByText("Your order didn't go through.")).toBeInTheDocument();
    expect(screen.queryByText(/can't place your order/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try Again' })).not.toBeInTheDocument();
    expect(fetchMenu).toHaveBeenCalledTimes(1);

    createCheckout.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: /Pay · ₹180/ }));
    await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(2));
  });

  it("sends the cart's store with the order", async () => {
    fetchMenu.mockResolvedValue(menuAt(90));
    createCheckout.mockReturnValueOnce(new Promise(() => {}));
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /Pay · ₹180/ }));
    await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(1));
    expect(createCheckout.mock.calls[0]![0]).toMatchObject({ storeId: 's1' });
  });

  it('keeps Pay off for a paused store and says why', async () => {
    const open = menuAt(90);
    fetchMenu.mockResolvedValue({
      ...open,
      store: { ...open.store, openState: 'PAUSED', isOpen: false, openLabel: 'Back in 15 minutes' },
    });
    await renderReady();
    expect(await screen.findByText('Back in 15 minutes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pay · ₹180/ })).toBeDisabled();
  });

  it('keeps the cart and shows the reason when the store closed meanwhile', async () => {
    fetchMenu.mockResolvedValue(menuAt(90));
    const message = 'Cafe opens tomorrow at 9:00 AM.';
    createCheckout.mockRejectedValueOnce(new ApiError(400, 'STORE_CLOSED', message));
    await renderReady();
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /Pay · ₹180/ }));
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
    createCheckout.mockRejectedValueOnce(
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
    fireEvent.click(await screen.findByRole('button', { name: /Pay · ₹230/ }));
    await waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(2));

    // The line with the Shot is the one flagged, not the other Espresso, and Pay is off: no second refused order.
    await waitFor(() => expect(document.querySelectorAll('[data-flagged]')).toHaveLength(1));
    expect(document.querySelector('[data-flagged]')).toHaveTextContent('Shot');
    expect(screen.getByRole('button', { name: /Pay · ₹/ })).toBeDisabled();
    submitForm();
    expect(createCheckout).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Fix cart' }));
    expect(useCartStore.getState().lines.map((l) => l.lineKey)).toEqual(['i1:reg']);
    await waitFor(() => expect(screen.getByRole('button', { name: /Pay · ₹90/ })).toBeEnabled());
  });
});

describe('CheckoutPage wait quote', () => {
  beforeEach(() => {
    sessionStorage.clear();
    useCheckoutDraftStore.getState().reset();
    useCheckoutKeyStore.getState().reset();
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
    expect(screen.getByRole('button', { name: /Pay · ₹180/ })).toBeDisabled();
    answer(QUOTE);
    expect(await screen.findByText('Ready in ~12–15 min')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pay · ₹180/ })).toBeEnabled();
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
    expect(createCheckout).not.toHaveBeenCalled();
  });

  it('lets Pay go ahead when the API has no quote route (404, mid-deploy)', async () => {
    quoteCheckout.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'No route matches.'));
    renderCheckout();
    expect(await screen.findByText("We couldn't check the wait.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pay · ₹180/ })).toBeEnabled();
  });

  it('offers a retry when the quote fails, and Pay stays off until it succeeds', async () => {
    quoteCheckout.mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'Offline.'));
    renderCheckout();
    expect(await screen.findByText("We couldn't check the wait.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pay · ₹180/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(await screen.findByText('Ready in ~12–15 min')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pay · ₹180/ })).toBeEnabled();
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
    useCheckoutKeyStore.getState().reset();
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

  it('asks to pay online, shows the policy it sends, and never says the counter, paid or simulated', async () => {
    await renderReady();
    expect(screen.getByRole('button', { name: 'Pay · ₹180' })).toBeEnabled();
    expect(screen.getByText(STANDARD_POLICY.summary)).toBeInTheDocument();
    expect(screen.getByText(/You'll pay on the next screen/)).toBeInTheDocument();
    expect(screen.queryByText(/counter/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/simulated/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Place order/ })).not.toBeInTheDocument();
  });

  it('links to the full refund and cancellation rules beside Pay', async () => {
    await renderReady();
    expect(screen.getByRole('link', { name: 'Refunds and cancellation' })).toHaveAttribute(
      'href',
      '/policies',
    );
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

const SESSION = {
  provider: 'fake',
  session: { mode: 'redirect' as const, url: '/api/fake-gateway/g1' },
  expiresAt: '2026-12-15T12:10:00.000Z',
};

describe('CheckoutPage once the checkout starts', () => {
  beforeEach(() => {
    sessionStorage.clear();
    createCheckout.mockReset();
    leavePage.mockReset();
    useCheckoutDraftStore.getState().reset();
    useCheckoutKeyStore.getState().reset();
    useCheckoutDraftStore.getState().setField('name', 'Ravi');
    useCheckoutDraftStore.getState().setField('phone', '9876543210');
    useCartStore.setState({ lines: [ESPRESSO_LINE] });
  });

  // P5 PR 12: the cart and the key outlive the trip to the payment page, so a failed or abandoned payment comes back
  // to a whole cart and a retry is the same checkout. The order page clears them once it sees the order paid.
  it('leaves for the payment page with the policy version it showed, keeping the cart and the key', async () => {
    createCheckout.mockResolvedValueOnce({
      order: { id: 'o1', orderNumber: 1001 },
      payment: SESSION,
    });
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));

    await waitFor(() => expect(leavePage).toHaveBeenCalledWith('/api/fake-gateway/g1'));
    expect(createCheckout.mock.calls[0]?.[0]).toMatchObject({
      policyVersion: STANDARD_POLICY.version,
    });
    expect(screen.getByRole('button', { name: /Opening payment/ })).toBeDisabled();
    expect(useCartStore.getState().lines).toHaveLength(1);
    expect(useCheckoutKeyStore.getState()).toMatchObject({
      idempotencyKey: createCheckout.mock.calls[0]?.[0].idempotencyKey,
      orderId: 'o1',
    });
  });

  it('stays on the policy page when the answer to Pay arrives after the customer opened it', async () => {
    let answer!: (value: unknown) => void;
    createCheckout.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<CheckoutPage />} />
          <Route path="/policies" element={<p>policy page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText(/Ready in ~/);
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    fireEvent.click(screen.getByRole('link', { name: 'Refunds and cancellation' }));
    expect(screen.getByText('policy page')).toBeInTheDocument();

    await act(async () => answer({ order: { id: 'o1', orderNumber: 1001 }, payment: SESSION }));

    // The order was recorded, so the answer was handled; only the trip to the payment page is dropped.
    expect(useCheckoutKeyStore.getState().orderId).not.toBeNull();
    expect(leavePage).not.toHaveBeenCalled();
  });

  it('opens a Cashfree session through its SDK; a failed load shows the error and Pay works again', async () => {
    const checkout = vi.fn().mockResolvedValue(undefined);
    createCheckout.mockResolvedValue({
      order: { id: 'o1', orderNumber: 1001 },
      payment: {
        ...SESSION,
        provider: 'cashfree',
        session: { mode: 'sdk', provider: 'cashfree', sessionId: 's1', environment: 'sandbox' },
      },
    });
    const append = vi.spyOn(document.head, 'appendChild').mockImplementation((node) => {
      queueMicrotask(() => (node as HTMLScriptElement).onerror?.(new Event('error')));
      return node;
    });
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    expect(await screen.findByText(/couldn't open the payment page/)).toBeInTheDocument();
    expect(leavePage).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Pay/ })).toBeEnabled();

    append.mockRestore();
    window.Cashfree = () => ({ checkout });
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() =>
      expect(checkout).toHaveBeenCalledWith({ paymentSessionId: 's1', redirectTarget: '_self' }),
    );
    // The same checkout: the second Pay sent the first one's key.
    expect(createCheckout.mock.calls[1]?.[0].idempotencyKey).toBe(
      createCheckout.mock.calls[0]?.[0].idempotencyKey,
    );
    delete window.Cashfree;
  });

  it('goes straight to the order when the key answers with a checkout already paid', async () => {
    createCheckout.mockResolvedValueOnce({ order: { id: 'o1', orderNumber: 1001 }, payment: null });
    render(
      <MemoryRouter initialEntries={['/checkout']}>
        <Routes>
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/orders/:id" element={<p>Order page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText(/Ready in ~/);
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    expect(await screen.findByText('Order page')).toBeInTheDocument();
    expect(leavePage).not.toHaveBeenCalled();
  });

  it('with payments off, says Place order and that payment is at the counter, then goes to the placed order', async () => {
    quoteCheckout.mockResolvedValue({ ...QUOTE, payAtCounter: true });
    createCheckout.mockResolvedValueOnce({ order: { id: 'o1', orderNumber: 1001 }, payment: null });
    render(
      <MemoryRouter initialEntries={['/checkout']}>
        <Routes>
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/orders/:id" element={<p>Order page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText(/Ready in ~/);
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull();
    expect(screen.getByText('You pay at the counter when you collect.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Place order · ₹/ }));
    expect(await screen.findByText('Order page')).toBeInTheDocument();
    expect(leavePage).not.toHaveBeenCalled();
  });

  it('shows the new policy when the café changed it, and the next Pay agrees to that one with a new key', async () => {
    createCheckout
      .mockRejectedValueOnce(
        new ApiError(409, 'POLICY_CHANGED', 'The café changed its cancellation policy.', {
          kind: 'policyChanged',
          version: STANDARD_POLICY.version + 1,
          summary: 'No refunds once it is being made.',
        }),
      )
      .mockResolvedValueOnce({ order: { id: 'o1', orderNumber: 1001 }, payment: SESSION });
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    expect(await screen.findByText('No refunds once it is being made.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Pay/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(2));
    const [first, second] = createCheckout.mock.calls.map(([input]) => input);
    expect(second?.policyVersion).toBe(STANDARD_POLICY.version + 1);
    expect(second?.idempotencyKey).not.toBe(first?.idempotencyKey);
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
    createCheckout.mockReset();
    leavePage.mockReset();
    createCheckout.mockResolvedValue({ order: { id: 'o1', orderNumber: 1001 }, payment: SESSION });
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
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    expect(screen.getByText('Please enter your phone number.')).toBeInTheDocument();
    expect(screen.getByLabelText('Phone')).toHaveFocus();
    expect(createCheckout).not.toHaveBeenCalled();

    // The server normalised what was typed; the store shows its answer.
    fetchMe.mockResolvedValue({ user: account('+919876543210') });
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '98765 43210' } });
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(useAuthStore.getState().user?.phone).toBe('+919876543210'));
    // The country picker's code joins the number (P15): the order carries it whole.
    expect(createCheckout.mock.calls[0]?.[0].customerPhone).toBe('+919876543210');
  });

  it('does not show the typed number when the profile save failed on the server', async () => {
    useAuthStore.setState({ user: account(null) });
    // The order went through, but /auth/me still has no phone.
    fetchMe.mockResolvedValue({ user: account(null) });
    await renderReady();
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '98765 43210' } });
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(fetchMe).toHaveBeenCalledOnce());
    // It goes on to pay; the cart waits for the paid order (P5 PR 12).
    await waitFor(() => expect(leavePage).toHaveBeenCalled());
    expect(useAuthStore.getState().user?.phone).toBeNull();
  });

  it('stays signed in and succeeds when the profile read fails', async () => {
    useAuthStore.setState({ user: account(null), token: 't' });
    fetchMe.mockRejectedValue(new ApiError(0, 'NETWORK_ERROR', 'Offline.'));
    await renderReady();
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '98765 43210' } });
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(fetchMe).toHaveBeenCalledOnce());
    // It goes on to pay; the cart waits for the paid order (P5 PR 12).
    await waitFor(() => expect(leavePage).toHaveBeenCalled());
    expect(useAuthStore.getState().token).toBe('t');
  });

  it('orders with the number the profile has, asking for nothing', async () => {
    useAuthStore.setState({ user: account('9876543210') });
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(createCheckout).toHaveBeenCalledOnce());
    expect(createCheckout.mock.calls[0]?.[0].customerPhone).toBe('9876543210');
    // It goes on to pay; the cart waits for the paid order (P5 PR 12).
    await waitFor(() => expect(leavePage).toHaveBeenCalled());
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
    createCheckout.mockReset();
    useCheckoutDraftStore.getState().reset();
    useCheckoutKeyStore.getState().reset();
    useCheckoutDraftStore.getState().setField('name', 'Ravi');
    useCheckoutDraftStore.getState().setField('phone', '9876543210');
  });

  // The lost attempt may have taken the last stock, so the refreshed menu shows the line sold out. Pay must still send
  // the same key: the server answers with the order it placed (the 2026-12-04 audit's sold-out retry gap).
  it('lets Pay retry the same key even when the line now reads sold out', async () => {
    useCartStore.setState({ lines: [{ ...ESPRESSO_LINE, maxQuantity: 0 }] });
    const key = useCheckoutKeyStore
      .getState()
      .ensureKey(attemptCart(useCartStore.getState().lines));
    createCheckout.mockReturnValueOnce(new Promise(() => {}));
    await renderReady();

    const pay = screen.getByRole('button', { name: /^Pay/ });
    expect(pay).toBeEnabled();
    fireEvent.click(pay);
    await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(1));
    expect(createCheckout.mock.calls[0]?.[0].idempotencyKey).toBe(key);
  });

  it('keeps Pay off for a sold-out line when no earlier Pay is unanswered', async () => {
    useCartStore.setState({ lines: [{ ...ESPRESSO_LINE, maxQuantity: 0 }] });
    await renderReady();
    expect(screen.getByRole('button', { name: /^Pay/ })).toBeDisabled();
  });

  // The duplicate-order path code review found (2026-12-09): the first Pay placed the order but its answer was lost, a
  // quick second tap was refused by the rate limiter before the server looked at the key, and dropping the key there
  // let the third Pay place a second order. A refusal before the replay check proves nothing about the key.
  it('keeps the key through a refusal given before the replay check, so a later Pay can only replay', async () => {
    useCartStore.setState({ lines: [ESPRESSO_LINE] });
    createCheckout
      .mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', 'We could not reach the server.'))
      .mockRejectedValueOnce(new ApiError(429, 'RATE_LIMITED', 'Too many requests.'))
      .mockReturnValueOnce(new Promise(() => {}));
    await renderReady();

    for (const calls of [1, 2]) {
      fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
      await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(calls));
      await waitFor(() => expect(screen.getByRole('button', { name: /^Pay/ })).toBeEnabled());
    }
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(3));
    const keys = createCheckout.mock.calls.map(([input]) => input.idempotencyKey);
    expect(new Set(keys).size).toBe(1);
  });

  // Only a refusal the server gives after its replay check (server order.service createCheckout) proves the key placed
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
    // After the replay check: the key's checkout cannot be paid, or never started under the old policy.
    { status: 409, code: 'POLICY_CHANGED', kept: false },
    { status: 409, code: 'CHECKOUT_EXPIRED', kept: false },
    // The server let that checkout go and freed the key itself: the same key starts afresh.
    { status: 503, code: 'PAYMENT_UNAVAILABLE', kept: true },
  ])('a $status $code answer keeps the key: $kept', async ({ status, code, kept }) => {
    useCartStore.setState({ lines: [ESPRESSO_LINE] });
    createCheckout.mockRejectedValueOnce(new ApiError(status, code, 'Not now.'));
    await renderReady();

    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(1));
    const sent = createCheckout.mock.calls[0]?.[0].idempotencyKey;
    await waitFor(() =>
      expect(useCheckoutKeyStore.getState().idempotencyKey).toBe(kept ? sent : null),
    );
  });

  // The key outlives an ITEM_UNAVAILABLE refusal, but the stock exemption must not hide the line it names: the customer
  // sees it flagged and Pay stays off until the cart changes (code review, 2026-12-14).
  it('flags the line an ITEM_UNAVAILABLE refusal names, and keeps Pay off, while keeping the key', async () => {
    useCartStore.setState({ lines: [ESPRESSO_LINE] });
    createCheckout.mockRejectedValueOnce(
      new ApiError(409, 'ITEM_UNAVAILABLE', 'Espresso is not available.', {
        menuItemId: ESPRESSO_LINE.menuItemId,
      }),
    );
    await renderReady();

    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(screen.getByText('Sold out')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /^Pay/ })).toBeDisabled();
    expect(useCheckoutKeyStore.getState().idempotencyKey).toBe(
      createCheckout.mock.calls[0]?.[0].idempotencyKey,
    );
  });

  // The exemption is for the cart the lost Pay sent: an item added since is not excused (code review, 2026-12-09).
  it('flags a sold-out item added after the unanswered Pay, and keeps Pay off', async () => {
    useCartStore.setState({ lines: [ESPRESSO_LINE] });
    useCheckoutKeyStore.getState().ensureKey(attemptCart(useCartStore.getState().lines));
    useCartStore.setState({
      lines: [
        ESPRESSO_LINE,
        { ...ESPRESSO_LINE, lineKey: 'i2', menuItemId: 'i2', name: 'Cold Coffee', maxQuantity: 0 },
      ],
    });
    await renderReady();

    expect(screen.getByRole('button', { name: /^Pay/ })).toBeDisabled();
    expect(screen.getByText('Sold out')).toBeInTheDocument();
  });

  // lineProblem reports sold-out before stale options, so a line with both once slipped past the "choose again" block.
  it('keeps Pay off for a line that is both sold out and has stale options', async () => {
    useCartStore.setState({ lines: [{ ...ESPRESSO_LINE, maxQuantity: 0, optionsStale: true }] });
    useCheckoutKeyStore.getState().ensureKey(attemptCart(useCartStore.getState().lines));
    await renderReady();

    expect(screen.getByRole('button', { name: /^Pay/ })).toBeDisabled();
  });

  // Stock cannot excuse a retry, but a line whose options changed would be refused again whatever key it goes under.
  it('still flags a line to choose again, and keeps Pay off, while a Pay is unanswered', async () => {
    useCartStore.setState({
      lines: [
        { ...ESPRESSO_LINE, optionsStale: true },
        { ...ESPRESSO_LINE, lineKey: 'i2', menuItemId: 'i2', name: 'Cold Coffee', maxQuantity: 0 },
      ],
    });
    useCheckoutKeyStore.getState().ensureKey(attemptCart(useCartStore.getState().lines));
    await renderReady();

    expect(screen.getByRole('button', { name: /^Pay/ })).toBeDisabled();
    expect(screen.getByText('Choose again')).toBeInTheDocument();
    // The stock problem is the one the retry is allowed past: not flagged.
    expect(screen.queryByText('Sold out')).not.toBeInTheDocument();
    expect(document.querySelectorAll('[data-flagged]')).toHaveLength(1);
  });

  // The retry that gets through is on its way to pay: no "Sold out" on what is being paid for.
  it('shows no problem on the lines of a checkout on its way to the payment page', async () => {
    useCartStore.setState({ lines: [{ ...ESPRESSO_LINE, maxQuantity: 0 }] });
    useCheckoutKeyStore.getState().ensureKey(attemptCart(useCartStore.getState().lines));
    createCheckout.mockResolvedValueOnce({
      order: { id: 'o1', orderNumber: 1001 },
      payment: SESSION,
    });
    await renderReady();

    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    expect(await screen.findByRole('button', { name: /Opening payment/ })).toBeInTheDocument();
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
    createCheckout.mockReset();
    sessionUserId.current = 'u1';
    sendEmailCode.mockReset();
    sendEmailCode.mockResolvedValue(undefined);
    verifyEmailCode.mockReset();
    useCheckoutDraftStore.getState().reset();
    useCheckoutKeyStore.getState().reset();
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
    createCheckout.mockRejectedValueOnce(
      new ApiError(403, 'VERIFICATION_REQUIRED', 'Please verify your email before ordering.', {
        kind: 'verification',
        email: true,
        phone: false,
      }),
    );
    createCheckout.mockReturnValueOnce(new Promise(() => {}));
    verifyEmailCode.mockResolvedValue({ user: account(true) });
    // The sheet reads the profile again after the proof; that read is what the store keeps.
    fetchMe.mockResolvedValue({ user: account(true) });
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));

    const sheet = await screen.findByRole('dialog', { name: 'Verify your email to order' });
    // The sheet sends the code from an effect after it opens: on a loaded runner that lands a beat after the dialog.
    await waitFor(() => expect(sendEmailCode).toHaveBeenCalledWith('ravi@example.com'));
    // The refusal is the sheet, not an error card; the cart is kept.
    expect(screen.queryByText("Your order didn't go through.")).not.toBeInTheDocument();
    expect(useCartStore.getState().lines).toHaveLength(1);

    fireEvent.change(within(sheet).getByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verify' }));

    await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(2));
    const [first, second] = createCheckout.mock.calls.map(([input]) => input.idempotencyKey);
    expect(second).toBe(first);
    expect(useAuthStore.getState().user?.emailVerified).toBe(true);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not place the order when another tab signed in a different account', async () => {
    createCheckout.mockRejectedValueOnce(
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
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Verify your email to order' });
    fireEvent.change(within(sheet).getByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verify' }));

    expect(await screen.findByText(/signed in as someone else/)).toBeInTheDocument();
    expect(createCheckout).toHaveBeenCalledTimes(1);
  });

  it('opens the phone sheet for a phone-only refusal, with the number the order used', async () => {
    createCheckout.mockRejectedValueOnce(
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
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    const sheet = within(
      await screen.findByRole('dialog', { name: 'Verify your number to order' }),
    );
    expect(sheet.getByLabelText('Phone')).toHaveValue(
      useAuthStore.getState().user?.phone?.replace(/^\+91/, '') ?? '',
    );
  });

  it('places the order again with a number changed and proved in the sheet, not the old draft', async () => {
    createCheckout.mockRejectedValueOnce(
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
    requestPhoneChange.mockResolvedValue();
    confirmPhoneChange.mockResolvedValue();
    const before = useAuthStore.getState().user;
    if (before) fetchMe.mockResolvedValue({ user: { ...before, phone: '+919123456780' } });
    await renderReady();
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    const sheet = within(
      await screen.findByRole('dialog', { name: 'Verify your number to order' }),
    );
    fireEvent.change(sheet.getByLabelText('Phone'), { target: { value: '91234 56780' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Send code' }));
    const code = within(await screen.findByRole('dialog', { name: 'Verify your number' }));
    fireEvent.change(code.getByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.click(code.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(2));
    expect(createCheckout.mock.calls[1]?.[0].customerPhone).toBe('+919123456780');
  });
});

// P7-B.5: a cart held for a pre-order's pickup.
describe('CheckoutPage for a pre-order', () => {
  const ramen = {
    runId: 'r1',
    name: 'Ramen night',
    cutoffAt: '2099-12-25T11:30:00.000Z',
    pickupFrom: '2099-12-25T14:00:00.000Z',
    pickupUntil: '2099-12-25T15:00:00.000Z',
    allowNotes: false,
  };
  beforeEach(() => {
    sessionStorage.clear();
    createCheckout.mockReset();
    useCheckoutDraftStore.getState().reset();
    useCheckoutKeyStore.getState().reset();
    useCheckoutDraftStore.getState().setField('name', 'Ravi');
    useCheckoutDraftStore.getState().setField('phone', '9876543210');
    useCartStore.setState({ lines: [{ ...ESPRESSO_LINE, note: 'less ice' }], run: ramen });
    quoteCheckout.mockResolvedValue({
      ...QUOTE,
      preorder: {
        runId: 'r1',
        name: 'Ramen night',
        pickupFrom: ramen.pickupFrom,
        pickupUntil: ramen.pickupUntil,
      },
      cancellationPolicy: {
        ...STANDARD_POLICY,
        summary: 'Free to cancel until 25 Dec, 5:00 pm. After that, no cancellation or refund.',
      },
    });
  });

  it('shows the pickup window and the cancel sentence, quotes and places for the run, and sends no note it would refuse', async () => {
    createCheckout.mockReturnValueOnce(new Promise(() => {}));
    renderCheckout();
    await screen.findByText(/Ramen night: pickup/);
    expect(screen.queryByText(/Ready in/)).not.toBeInTheDocument();
    expect(screen.getByText(/Free to cancel until/)).toBeInTheDocument();
    // The run takes no notes: neither the order's nor a line's field is offered.
    expect(screen.queryByLabelText('Note for the kitchen')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Note for Espresso/)).not.toBeInTheDocument();
    expect(quoteCheckout.mock.calls[0]?.[0]).toMatchObject({ windowRunId: 'r1' });

    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(1));
    const sent = createCheckout.mock.calls[0]![0];
    expect(sent).toMatchObject({ windowRunId: 'r1' });
    expect(sent.items[0]).not.toHaveProperty('note');
  });

  it('sends the WhatsApp handoff the cart came from', async () => {
    useCartStore.setState({ handoffId: 'h1' });
    createCheckout.mockReturnValueOnce(new Promise(() => {}));
    renderCheckout();
    await screen.findByText(/Ramen night: pickup/);
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(1));
    expect(createCheckout.mock.calls[0]![0]).toMatchObject({ handoffId: 'h1' });
  });

  it('sends a line note where the run takes notes', async () => {
    useCartStore.setState({ run: { ...ramen, allowNotes: true } });
    createCheckout.mockReturnValueOnce(new Promise(() => {}));
    renderCheckout();
    await screen.findByText(/Ramen night: pickup/);
    expect(screen.getByLabelText(/Note for Espresso/)).toHaveValue('less ice');
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(1));
    expect(createCheckout.mock.calls[0]![0].items[0]).toMatchObject({ note: 'less ice' });
  });

  it('keeps Pay off for a saved cart whose run has closed, and says so', async () => {
    useCartStore.setState({ run: { ...ramen, cutoffAt: '2020-01-01T00:00:00.000Z' } });
    renderCheckout();
    await screen.findByText(/Ramen night: pickup/);
    expect(screen.getByText('Ramen night has stopped taking orders.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Pay/ })).toBeDisabled();
  });

  it('keeps Pay off after the cutoff when the unanswered Pay was for another run with the same lines', async () => {
    useCartStore.setState({ run: { ...ramen, cutoffAt: '2020-01-01T00:00:00.000Z' } });
    // Sent for an earlier pickup; the cart was replaced by the same items for this one, keeping the key.
    useCheckoutKeyStore
      .getState()
      .ensureKey(attemptCart(useCartStore.getState().lines, 'other-run'));
    renderCheckout();
    await screen.findByText(/Ramen night: pickup/);
    expect(screen.getByText('Ramen night has stopped taking orders.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Pay/ })).toBeDisabled();
  });

  it('lets an unanswered Pay be sent again under its key after the run has closed', async () => {
    useCartStore.setState({ run: { ...ramen, cutoffAt: '2020-01-01T00:00:00.000Z' } });
    const key = useCheckoutKeyStore
      .getState()
      .ensureKey(attemptCart(useCartStore.getState().lines, ramen.runId));
    quoteCheckout.mockRejectedValue(
      new ApiError(400, 'ORDER_WINDOW_CLOSED', 'Orders for this pickup have closed.'),
    );
    createCheckout.mockReturnValueOnce(new Promise(() => {}));
    renderCheckout();
    await waitFor(() => expect(quoteCheckout).toHaveBeenCalled());
    expect(screen.queryByText('Ramen night has stopped taking orders.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(1));
    expect(createCheckout.mock.calls[0]![0].idempotencyKey).toBe(key);
  });

  it('offers no retry for a closed run’s refused quote: it could only be refused again', async () => {
    useCartStore.setState({ run: { ...ramen, cutoffAt: '2020-01-01T00:00:00.000Z' } });
    quoteCheckout.mockRejectedValue(
      new ApiError(400, 'ORDER_WINDOW_CLOSED', 'Orders for this pickup have closed.'),
    );
    renderCheckout();
    await screen.findByText('Ramen night has stopped taking orders.');
    await waitFor(() => expect(quoteCheckout).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
  });

  const fixedMenu = (price: number, openState: 'OPEN' | 'PAUSED' = 'OPEN') =>
    ({
      store: { name: 'Cafe', openState, openLabel: 'Back soon', allowOrderNotes: true },
      popular: [],
      modifierGroups: {
        size: {
          id: 'size',
          name: 'Size',
          minSelect: 1,
          maxSelect: 1,
          options: [
            { id: 'small', name: 'Small', priceDelta: 5, isDefault: true, isAvailable: true },
          ],
        },
      },
      categories: [
        {
          name: 'Coffee',
          items: [
            {
              id: 'i1',
              name: 'Espresso',
              price: 80,
              modifierGroupIds: ['size'],
              preorder: [{ runId: 'r1', allowModifiers: false, price }],
            },
          ],
        },
      ],
    }) as unknown as MenuResponse;

  it('pays for an open run while the store is paused for ordinary orders', async () => {
    fetchMenu.mockResolvedValue(fixedMenu(90, 'PAUSED'));
    renderCheckout();
    await screen.findByText(/Ramen night: pickup/);
    await waitFor(() => expect(screen.getByRole('button', { name: /^Pay/ })).toBeEnabled());
    expect(screen.queryByText(/isn't taking orders/)).not.toBeInTheDocument();
  });

  it("reprices a fixed-choice line to the run's price, adding no default choice", async () => {
    fetchMenu.mockReset();
    fetchMenu.mockResolvedValueOnce(fixedMenu(90)).mockResolvedValue(fixedMenu(110));
    createCheckout.mockRejectedValueOnce(
      new ApiError(409, 'PRICE_CHANGED', 'The price of Espresso just changed.'),
    );
    renderCheckout();
    await screen.findByText(/Ramen night: pickup/);
    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    await waitFor(() => expect(useCartStore.getState().lines[0]?.unitPrice).toBe(110));
    expect(useCartStore.getState().lines[0]?.options).toEqual([]);
  });

  describe('as the cutoff passes', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date(Date.parse(ramen.cutoffAt) - 60_000));
    });
    afterEach(() => vi.useRealTimers());

    it('turns Pay off on a page left open', async () => {
      renderCheckout();
      await screen.findByText(/Ramen night: pickup/);
      expect(screen.getByRole('button', { name: /^Pay/ })).toBeEnabled();
      await act(() => vi.advanceTimersByTimeAsync(61_000));
      expect(screen.getByText('Ramen night has stopped taking orders.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Pay/ })).toBeDisabled();
    });

    it('sends nothing on a tap when the timer has not fired yet (a phone that slept)', async () => {
      renderCheckout();
      await screen.findByText(/Ramen night: pickup/);
      vi.setSystemTime(new Date(ramen.cutoffAt));
      fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
      expect(createCheckout).not.toHaveBeenCalled();
      expect(screen.getByText('Ramen night has stopped taking orders.')).toBeInTheDocument();
    });
  });

  it('asks for no new quote while a line note is typed: a note changes no price or wait', async () => {
    useCartStore.setState({ run: { ...ramen, allowNotes: true } });
    quoteCheckout.mockClear();
    renderCheckout();
    await screen.findByText(/Ramen night: pickup/);
    await waitFor(() => expect(quoteCheckout).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText(/Note for Espresso/), {
      target: { value: 'no ice' },
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(quoteCheckout).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /^Pay/ })).toBeEnabled();
  });
});
