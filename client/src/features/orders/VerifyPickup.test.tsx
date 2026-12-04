import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeOrder } from '../../test/orderFixture';

const verifyPickup = vi.hoisted(() => vi.fn());
const collectOrder = vi.hoisted(() => vi.fn());
vi.mock('../../services/orders', () => ({ verifyPickup, collectOrder }));
vi.mock('../../lib/useBackToClose', () => ({ useBackToClose: () => {} }));

const scanHandler = vi.hoisted(() => ({ current: null as ((text: string) => void) | null }));
vi.mock('./useQrScanner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./useQrScanner')>();
  return {
    useQrScanner: (active: boolean, onScan: (text: string) => void) => {
      scanHandler.current = onScan;
      return actual.useQrScanner(active, onScan);
    },
  };
});

const { ApiError } = await import('../../services/api');
const { VerifyPickup } = await import('./VerifyPickup');
const { useQrScanner } = await import('./useQrScanner');

const card = makeOrder();
const collected = makeOrder({ status: 'COLLECTED' });

// fireEvent stands in for a user: the click and type calls below read the same.
const user = { click: async (el: Element) => void fireEvent.click(el) };

function setup() {
  const onClose = vi.fn();
  const onCollected = vi.fn();
  render(<VerifyPickup storeId="s1" order={card} onClose={onClose} onCollected={onCollected} />);
  return { onClose, onCollected, user };
}

async function typeAndCheck(_user: typeof user, code: string) {
  fireEvent.change(screen.getByLabelText(/6-digit code/i), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'Check code' }));
}

describe('VerifyPickup', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    verifyPickup.mockReset();
    collectOrder.mockReset();
  });

  it('asks for the six digits with a numeric keypad and a one-time-code hint', () => {
    setup();
    const field = screen.getByLabelText(/6-digit code/i);
    expect(field).toHaveAttribute('inputmode', 'numeric');
    expect(field).toHaveAttribute('autocomplete', 'one-time-code');
    expect(screen.getByRole('button', { name: 'Check code' })).toBeDisabled();
  });

  it('types the code, shows the match and hands over with CODE', async () => {
    verifyPickup.mockResolvedValue([card]);
    collectOrder.mockResolvedValue(collected);
    const { user, onCollected, onClose } = setup();
    await typeAndCheck(user, '123456');
    expect(verifyPickup).toHaveBeenCalledWith('s1', '123456');
    expect(await screen.findByText('A-017')).toBeInTheDocument();
    expect(screen.getByText('Anishka')).toBeInTheDocument();
    expect(screen.getByText(/Cold Coffee/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Hand over' }));
    expect(collectOrder).toHaveBeenCalledWith('s1', 'o1', { method: 'CODE', code: '123456' });
    await waitFor(() => expect(onCollected).toHaveBeenCalledWith(collected));
    expect(onClose).toHaveBeenCalled();
  });

  // The customer pays at the counter: the match says how much to take before Hand over.
  it('shows how much to collect on a match with no online payment, and nothing for one paid online', async () => {
    verifyPickup.mockResolvedValue([card]);
    const { user } = setup();
    await typeAndCheck(user, '123456');
    expect(await screen.findByText(/Collect/)).toHaveTextContent('Collect ₹240');

    verifyPickup.mockResolvedValue([{ ...card, payment: { state: 'PAID', provider: 'fake' } }]);
    await user.click(screen.getByRole('button', { name: 'Try another code' }));
    await typeAndCheck(user, '654321');
    expect(await screen.findByRole('button', { name: 'Hand over' })).toBeInTheDocument();
    expect(screen.queryByText(/Collect ₹/)).not.toBeInTheDocument();
  });

  it('says so on a miss and lets them try again', async () => {
    verifyPickup.mockRejectedValue(new ApiError(400, 'PICKUP_CODE_INVALID', 'Wrong code.'));
    const { user } = setup();
    await typeAndCheck(user, '000000');
    expect(await screen.findByText(/No order matches that code/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/6-digit code/i)).toHaveValue('');
    expect(collectOrder).not.toHaveBeenCalled();
  });

  it('lists several matches to choose by token', async () => {
    verifyPickup.mockResolvedValue([
      makeOrder({ id: 'a', pickup: { token: 'A-017', code: null, qrPayload: null } }),
      makeOrder({ id: 'b', pickup: { token: 'A-042', code: null, qrPayload: null } }),
    ]);
    collectOrder.mockResolvedValue(collected);
    const { user } = setup();
    await typeAndCheck(user, '123456');
    await user.click(await screen.findByRole('button', { name: 'A-042' }));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));
    expect(collectOrder).toHaveBeenCalledWith('s1', 'b', { method: 'CODE', code: '123456' });
  });

  it('collects with MANUAL after "Can\'t check the code"', async () => {
    collectOrder.mockResolvedValue(collected);
    const { user, onCollected } = setup();
    await user.click(screen.getByRole('button', { name: /Can.t check the code/ }));
    expect(screen.getByText('A-017')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Checked the name and token' }));
    expect(collectOrder).toHaveBeenCalledWith('s1', 'o1', { method: 'MANUAL' });
    await waitFor(() => expect(onCollected).toHaveBeenCalled());
    expect(verifyPickup).not.toHaveBeenCalled();
  });

  it('offers only the manual way once the order is locked', async () => {
    verifyPickup.mockResolvedValue([card]);
    collectOrder.mockRejectedValue(new ApiError(423, 'PICKUP_LOCKED', 'Locked.'));
    const { user } = setup();
    await typeAndCheck(user, '123456');
    await user.click(await screen.findByRole('button', { name: 'Hand over' }));
    expect(await screen.findByText(/Too many wrong codes/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Checked the name and token' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check code' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Try another code/ })).not.toBeInTheDocument();
  });

  it('after a lockout, hands over the order the code matched, not the ticket it was opened from', async () => {
    const matched = makeOrder({
      id: 'o9',
      pickup: { token: 'A-009', code: null, qrPayload: null },
    });
    verifyPickup.mockResolvedValue([matched]);
    collectOrder.mockRejectedValueOnce(new ApiError(423, 'PICKUP_LOCKED', 'Locked.'));
    collectOrder.mockResolvedValueOnce({ ...matched, status: 'COLLECTED' });
    const { user } = setup();
    await typeAndCheck(user, '123456');
    await user.click(await screen.findByRole('button', { name: 'Hand over' }));
    await user.click(await screen.findByRole('button', { name: 'Checked the name and token' }));
    await waitFor(() =>
      expect(collectOrder).toHaveBeenLastCalledWith('s1', 'o9', { method: 'MANUAL' }),
    );
    expect(screen.getByText('A-009')).toBeInTheDocument();
  });

  it('keeps the typed digits after a dropped connection, and clears them after a wrong code', async () => {
    verifyPickup.mockRejectedValueOnce(
      new ApiError(0, 'UNREACHABLE', "Couldn't reach the server."),
    );
    const { user } = setup();
    await typeAndCheck(user, '123456');
    expect(await screen.findByText(/reach the server/)).toBeInTheDocument();
    expect(screen.getByLabelText(/6-digit code/i)).toHaveValue('123456');
    verifyPickup.mockRejectedValueOnce(new ApiError(400, 'PICKUP_CODE_INVALID', 'No.'));
    fireEvent.click(screen.getByRole('button', { name: 'Check code' }));
    expect(await screen.findByText(/No order matches that code/)).toBeInTheDocument();
    expect(screen.getByLabelText(/6-digit code/i)).toHaveValue('');
  });

  it('reads the same QR again after a dropped connection, but not after a wrong code', async () => {
    const qr = 'fp1:abc-1:123456';
    verifyPickup.mockRejectedValueOnce(
      new ApiError(0, 'UNREACHABLE', "Couldn't reach the server."),
    );
    setup();
    scanHandler.current!(qr);
    expect(await screen.findByText(/reach the server/)).toBeInTheDocument();
    expect(verifyPickup).toHaveBeenCalledTimes(1);

    verifyPickup.mockRejectedValueOnce(new ApiError(400, 'PICKUP_CODE_INVALID', 'No.'));
    scanHandler.current!(qr);
    expect(await screen.findByText(/No order matches that code/)).toBeInTheDocument();
    expect(verifyPickup).toHaveBeenCalledTimes(2);

    scanHandler.current!(qr);
    expect(verifyPickup).toHaveBeenCalledTimes(2);
  });

  it('goes to the manual check when the scanned order is locked', async () => {
    verifyPickup.mockRejectedValue(new ApiError(423, 'PICKUP_LOCKED', 'Locked.'));
    const { user } = setup();
    await typeAndCheck(user, '123456');
    expect(await screen.findByText(/Too many wrong codes/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Checked the name and token' })).toBeInTheDocument();
  });

  it('offers only the manual way when codes are off', async () => {
    verifyPickup.mockResolvedValue([card]);
    collectOrder.mockRejectedValue(new ApiError(409, 'PICKUP_CODES_OFF', 'Off.'));
    const { user } = setup();
    await typeAndCheck(user, '123456');
    await user.click(await screen.findByRole('button', { name: 'Hand over' }));
    expect(await screen.findByText(/Codes are not checked here/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check code' })).not.toBeInTheDocument();
  });

  it('goes straight to the manual check when the code check says codes are off', async () => {
    verifyPickup.mockRejectedValue(new ApiError(409, 'PICKUP_CODES_OFF', 'Off.'));
    const { user } = setup();
    await typeAndCheck(user, '123456');
    expect(await screen.findByText(/Codes are not checked here/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Checked the name and token' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check code' })).not.toBeInTheDocument();
  });

  it('types only when the browser has no QR detector, with no error', () => {
    vi.stubGlobal('BarcodeDetector', undefined);
    setup();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/6-digit code/i)).toBeInTheDocument();
  });

  it('types only when the camera is refused, with no error', async () => {
    vi.stubGlobal('BarcodeDetector', class {});
    const getUserMedia = vi.fn().mockRejectedValue(new DOMException('no', 'NotAllowedError'));
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia } });
    setup();
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/6-digit code/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check code' })).toBeInTheDocument();
  });
});

function stubCamera() {
  const stop = vi.fn();
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  return { getUserMedia, stop };
}

describe("useQrScanner (the sheet's camera)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it('never opens the camera when the detector cannot be built', () => {
    const { getUserMedia } = stubCamera();
    vi.stubGlobal(
      'BarcodeDetector',
      class {
        constructor() {
          throw new Error('qr_code unsupported');
        }
      },
    );
    const { result } = renderHook(() => useQrScanner(true, () => {}));
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(result.current.scanning).toBe(false);
  });

  it('recovers from a refused camera on the next start', async () => {
    const { getUserMedia } = stubCamera();
    getUserMedia.mockRejectedValueOnce(new Error('denied'));
    vi.stubGlobal(
      'BarcodeDetector',
      class {
        detect = () => Promise.resolve([]);
      },
    );
    const video = document.createElement('video');
    video.play = () => Promise.resolve();
    const { result, rerender } = renderHook(
      ({ active }) => {
        const r = useQrScanner(active, () => {});
        (r.videoRef as { current: HTMLVideoElement }).current = video;
        return r;
      },
      { initialProps: { active: true } },
    );
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
    rerender({ active: false });
    rerender({ active: true });
    await waitFor(() => expect(result.current.scanning).toBe(true));
  });
});
