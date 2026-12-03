import { render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeOrder } from '../../test/orderFixture';
import { useWakeLock } from '../../lib/useWakeLock';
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

describe('useWakeLock (the card keeps the screen on)', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'wakeLock');
    vi.restoreAllMocks();
  });

  it('releases every sentinel when two requests overlap and both resolve', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const resolvers: Array<(s: WakeLockSentinel) => void> = [];
    const request = vi.fn(() => new Promise<WakeLockSentinel>((r) => resolvers.push(r)));
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    const sentinels = [0, 1].map(() => ({ release: vi.fn(() => Promise.resolve()) }));

    const { unmount } = renderHook(() => useWakeLock(true));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(request).toHaveBeenCalledTimes(2);
    resolvers.forEach((r, i) => r(sentinels[i] as unknown as WakeLockSentinel));
    await Promise.resolve();
    await Promise.resolve();
    unmount();

    expect(sentinels[0]?.release).toHaveBeenCalledTimes(1);
    expect(sentinels[1]?.release).toHaveBeenCalledTimes(1);
  });
});
