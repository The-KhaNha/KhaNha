import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeOrder } from '../../test/orderFixture';
import { PickupCard } from './PickupCard';

const ready = makeOrder({
  pickup: { token: 'A-017', code: '123456', qrPayload: 'fp1:o1:123456' },
});

describe('PickupCard', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows nothing before READY: the order page shows the token alone, in its hero', () => {
    const { container } = render(<PickupCard order={makeOrder({ status: 'PREPARING' })} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the token, the QR and the code in pairs when READY', async () => {
    render(<PickupCard order={ready} />);
    expect(screen.getByText('A-017')).toBeInTheDocument();
    expect(screen.getByText('12 34 56')).toBeInTheDocument();
    // The encoder loads with the card, not with the page.
    expect(await screen.findByRole('img', { name: /QR code/i })).toBeInTheDocument();
  });

  it('shows no QR when the order has a code but no payload', () => {
    render(
      <PickupCard
        order={makeOrder({ pickup: { token: 'A-017', code: '123456', qrPayload: null } })}
      />,
    );
    expect(screen.getByText('12 34 56')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('holds a screen wake lock while open and lets it go on unmount', async () => {
    const release = vi.fn(async () => {});
    const request = vi.fn(async () => ({ release }));
    vi.stubGlobal('navigator', { ...navigator, wakeLock: { request } });
    const { unmount } = render(<PickupCard order={ready} />);
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith('screen'));
    unmount();
    await vi.waitFor(() => expect(release).toHaveBeenCalled());
  });

  it('works where the wake lock is missing', () => {
    vi.stubGlobal('navigator', { ...navigator, wakeLock: undefined });
    render(<PickupCard order={ready} />);
    expect(screen.getByText('A-017')).toBeInTheDocument();
  });
});
