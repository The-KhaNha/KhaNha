import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_TITLE } from '../../config/app';
import type { Store, User } from '../../types/api';

const { services, config, fetchStoreByRef } = vi.hoisted(() => ({
  services: {
    createWhatsAppLink: vi.fn<(storeId: string) => Promise<{ url: string; expiresAt: string }>>(),
    setWhatsAppUpdates: vi.fn<(on: boolean) => Promise<void>>(),
    disconnectWhatsApp: vi.fn<() => Promise<void>>(),
    linkWhatsAppFromOrder:
      vi.fn<
        (
          orderId: string,
        ) => Promise<{ linked: true } | { linked: false; link: { url: string; expiresAt: string } }>
      >(),
  },
  config: { current: { features: { notifications_whatsapp: true } as Record<string, boolean> } },
  fetchStoreByRef: vi.fn<(ref: string) => Promise<Pick<Store, 'id' | 'whatsapp'>>>(),
}));
vi.mock('../../services/whatsapp', () => services);
vi.mock('../../services/stores', () => ({ fetchStoreByRef }));
vi.mock('../config/useConfig', () => ({ useConfig: () => config.current }));
const { assign } = vi.hoisted(() => ({ assign: vi.fn<(url: string) => void>() }));
vi.mock('../../lib/leaveApp', () => ({ leaveApp: assign }));

const { useAuthStore } = await import('../auth/authStore');
const { WhatsAppAsk } = await import('./WhatsAppAsk');
const { WhatsAppSwitch } = await import('./WhatsAppSwitch');
const { ApiError } = await import('../../services/api');

const user = (whatsapp?: User['whatsapp']): User => ({
  id: 'u1',
  name: 'Ann',
  email: 'ann@example.test',
  emailVerified: true,
  phone: '9876543210',
  role: 'CUSTOMER',
  createdAt: '2026-12-01T00:00:00Z',
  memberships: [],
  ownedBrands: [],
  ...(whatsapp && { whatsapp, phoneVerified: false }),
});

beforeEach(() => {
  vi.clearAllMocks();
  config.current = { features: { notifications_whatsapp: true } };
  useAuthStore.setState({ user: user({ linked: false, updates: false }) });
  services.createWhatsAppLink.mockResolvedValue({
    url: 'https://wa.me/919876543210?text=LINK%20ABCD2345',
    expiresAt: '2026-12-19T10:10:00Z',
  });
});

describe('WhatsAppAsk', () => {
  it("opens the café's chat with a fresh code on a tap", async () => {
    render(<WhatsAppAsk storeId="s1" number="919876543210" />);
    expect(screen.getByText(new RegExp(`${APP_TITLE} will message you`))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open WhatsApp' }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://wa.me/919876543210?text=LINK%20ABCD2345'),
    );
    expect(services.createWhatsAppLink).toHaveBeenCalledWith('s1');
  });

  it("says who will write: the café's number, or KhaNha's for a café on the shared number (P16)", () => {
    const { unmount } = render(<WhatsAppAsk storeId="s1" number="919876543210" />);
    expect(screen.getByText(/from this café’s number/)).toBeInTheDocument();
    unmount();
    render(<WhatsAppAsk storeId="s1" number="910000000001" shared />);
    expect(screen.getByText(/from KhaNha’s WhatsApp number/)).toBeInTheDocument();
  });

  it('on an order from the chat, links in one tap and opens nothing', async () => {
    services.linkWhatsAppFromOrder.mockResolvedValue({ linked: true });
    const refreshProfile = vi.fn(async () => true);
    useAuthStore.setState({ refreshProfile });
    render(<WhatsAppAsk storeId="s1" number="919876543210" orderId="o1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open WhatsApp' }));
    await waitFor(() => expect(refreshProfile).toHaveBeenCalled());
    expect(services.linkWhatsAppFromOrder).toHaveBeenCalledWith('o1');
    expect(services.createWhatsAppLink).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('says so when it linked but the profile did not refresh, and a tap tries again', async () => {
    services.linkWhatsAppFromOrder.mockResolvedValue({ linked: true });
    const refreshProfile = vi.fn(async () => false);
    useAuthStore.setState({ refreshProfile });
    render(<WhatsAppAsk storeId="s1" number="919876543210" orderId="o1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open WhatsApp' }));
    expect(await screen.findByText(/didn't catch up/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open WhatsApp' })).toBeEnabled();
  });

  it('on an order that cannot link at once, opens the chat with the code the server gave', async () => {
    services.linkWhatsAppFromOrder.mockResolvedValue({
      linked: false,
      link: {
        url: 'https://wa.me/919876543210?text=LINK%20WXYZ2345',
        expiresAt: '2026-12-19T10:10:00Z',
      },
    });
    render(<WhatsAppAsk storeId="s1" number="919876543210" orderId="o1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open WhatsApp' }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://wa.me/919876543210?text=LINK%20WXYZ2345'),
    );
    expect(services.createWhatsAppLink).not.toHaveBeenCalled();
  });

  it('says so and can be tapped again when the link fails', async () => {
    services.createWhatsAppLink.mockRejectedValueOnce(
      new ApiError(409, 'WHATSAPP_NOT_AVAILABLE', 'This café is not on WhatsApp yet.'),
    );
    render(<WhatsAppAsk storeId="s1" number="919876543210" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open WhatsApp' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This café is not on WhatsApp yet.');
    expect(screen.getByRole('button', { name: 'Open WhatsApp' })).toBeEnabled();
  });

  it.each([
    ['the store has no live number', () => {}, null],
    ['the flag is off', () => (config.current = { features: {} }), '91987'],
    ['nobody is signed in', () => useAuthStore.setState({ user: null }), '91987'],
    [
      'updates are already on',
      () => useAuthStore.setState({ user: user({ linked: true, updates: true }) }),
      '91987',
    ],
  ])('shows nothing when %s', (_label, arrange, number) => {
    arrange();
    const { container } = render(<WhatsAppAsk storeId="s1" number={number} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('offers a retry when the store lookup fails', async () => {
    fetchStoreByRef
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Down'))
      .mockResolvedValueOnce({
        id: 's1',
        whatsapp: { number: '919876543210', chatUrl: 'https://wa.me/919876543210', shared: false },
      });
    render(<WhatsAppAsk storeId="s1" />);
    fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByRole('button', { name: 'Open WhatsApp' })).toBeInTheDocument();
  });

  it("reads the store when the page has no number (the order page), and shows nothing for one that isn't live", async () => {
    fetchStoreByRef.mockResolvedValueOnce({
      id: 's1',
      whatsapp: { number: '919876543210', chatUrl: 'https://wa.me/919876543210', shared: false },
    });
    render(<WhatsAppAsk storeId="s1" />);
    expect(await screen.findByRole('button', { name: 'Open WhatsApp' })).toBeInTheDocument();
    expect(fetchStoreByRef).toHaveBeenCalledWith('s1');
  });
});

describe('WhatsAppSwitch', () => {
  it('says the chat is not connected, with no switch', () => {
    render(<WhatsAppSwitch />);
    expect(screen.getByText(/Not connected/)).toBeInTheDocument();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('turns updates off and re-reads the profile', async () => {
    useAuthStore.setState({ user: user({ linked: true, updates: true }) });
    const refresh = vi.spyOn(useAuthStore.getState(), 'refreshProfile').mockResolvedValue(true);
    useAuthStore.setState({ refreshProfile: refresh });
    render(<WhatsAppSwitch />);
    fireEvent.click(screen.getByRole('switch', { name: 'Updates on WhatsApp' }));
    await waitFor(() => expect(services.setWhatsAppUpdates).toHaveBeenCalledWith(false));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('disconnects after asking', async () => {
    useAuthStore.setState({ user: user({ linked: true, updates: false }) });
    useAuthStore.setState({ refreshProfile: vi.fn().mockResolvedValue(undefined) });
    render(<WhatsAppSwitch />);
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect WhatsApp' }));
    expect(services.disconnectWhatsApp).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(services.disconnectWhatsApp).toHaveBeenCalled());
  });

  it('renders nothing for a profile persisted before WhatsApp, while the flag is off', () => {
    config.current = { features: {} };
    useAuthStore.setState({ user: user() });
    const { container } = render(<WhatsAppSwitch />);
    expect(container).toBeEmptyDOMElement();
  });
});
