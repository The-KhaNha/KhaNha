import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../../types/api';

vi.mock('../../lib/supabase', () => ({
  getSupabase: () => Promise.reject(new Error('not in this test')),
  mayHaveSession: () => false,
}));
const { sendEmailCode, verifyEmailCode, fetchMe } = vi.hoisted(() => ({
  sendEmailCode: vi.fn<(email: string) => Promise<void>>(),
  verifyEmailCode: vi.fn<(code: string) => Promise<{ user: User }>>(),
  fetchMe: vi.fn<() => Promise<{ user: User }>>(),
}));
vi.mock('../../services/auth', () => ({
  sendEmailCode,
  verifyEmailCode,
  signIn: vi.fn(),
  signOut: vi.fn(async () => {}),
  fetchMe,
  register: vi.fn(),
}));
const { ApiError } = await import('../../services/api');
const { useAuthStore } = await import('./authStore');
const { VerifyEmailSheet } = await import('./VerifyEmailSheet');

const user = (emailVerified: boolean): User => ({
  id: 'u1',
  name: 'Ravi',
  email: 'ravi@example.com',
  emailVerified,
  phone: null,
  role: 'CUSTOMER',
  createdAt: '2026-11-01T00:00:00Z',
  memberships: [],
  ownedBrands: [],
});

const onVerified = vi.fn();
const onClose = vi.fn();
const open = () =>
  render(<VerifyEmailSheet email="ravi@example.com" onVerified={onVerified} onClose={onClose} />);

beforeEach(() => {
  sendEmailCode.mockReset();
  sendEmailCode.mockResolvedValue(undefined);
  verifyEmailCode.mockReset();
  fetchMe.mockReset();
  onVerified.mockReset();
  onClose.mockReset();
  useAuthStore.setState({ user: user(false), token: 't' });
});
afterEach(() => vi.useRealTimers());

describe('VerifyEmailSheet', () => {
  it('sends one code on open and says where it went', async () => {
    open();
    expect(await screen.findByText(/We sent a 6-digit code to ravi@example.com/)).toBeVisible();
    expect(sendEmailCode).toHaveBeenCalledTimes(1);
    expect(sendEmailCode).toHaveBeenCalledWith('ravi@example.com');
  });

  it('shows a wrong code on the field and does not close', async () => {
    verifyEmailCode.mockRejectedValueOnce(
      new ApiError(400, 'CODE_INVALID', 'That code is wrong or has expired.'),
    );
    open();
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '111111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('That code is wrong or has expired.')).toBeVisible();
    expect(screen.getByLabelText('Code')).toHaveAttribute('aria-invalid', 'true');
    expect(onVerified).not.toHaveBeenCalled();
  });

  it('reads the profile again (not the verify answer, which may predate a phone change) and calls onVerified', async () => {
    // The phone was saved while the code was being typed; the verify answer was built before that.
    useAuthStore.setState({ user: { ...user(false), phone: '9876543210' } });
    verifyEmailCode.mockResolvedValueOnce({ user: user(true) });
    fetchMe.mockResolvedValueOnce({ user: { ...user(true), phone: '9876543210' } });
    open();
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: ' 123456 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(onVerified).toHaveBeenCalled());
    // The server checks the code for the account's own address: only the code travels.
    expect(verifyEmailCode).toHaveBeenCalledWith('123456');
    expect(useAuthStore.getState().user).toMatchObject({
      emailVerified: true,
      phone: '9876543210',
    });
  });

  it('keeps the sheet open when the profile cannot be read, and Retry reads it without a new code', async () => {
    useAuthStore.setState({ user: user(false) });
    verifyEmailCode.mockResolvedValueOnce({ user: user(true) });
    fetchMe.mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', 'Offline.'));
    open();
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("couldn't refresh your profile");
    expect(onVerified).not.toHaveBeenCalled();

    fetchMe.mockResolvedValueOnce({ user: user(true) });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(onVerified).toHaveBeenCalled());
    expect(verifyEmailCode).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().user?.emailVerified).toBe(true);
  });

  it('waits out the countdown before another code can be sent', async () => {
    vi.useFakeTimers();
    open();
    await act(async () => {});
    const resend = screen.getByRole('button', { name: /Send a new code in 60s/ });
    expect(resend).toBeDisabled();
    for (let i = 0; i < 60; i += 1) await act(() => vi.advanceTimersByTimeAsync(1000));
    const ready = screen.getByRole('button', { name: 'Send a new code' });
    expect(ready).toBeEnabled();
    fireEvent.click(ready);
    await act(async () => {});
    expect(sendEmailCode).toHaveBeenCalledTimes(2);
  });

  it('offers a retry when the send fails', async () => {
    sendEmailCode.mockRejectedValueOnce(
      new ApiError(0, 'UNREACHABLE', "We couldn't reach the server."),
    );
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't reach the server.");
    fireEvent.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(await screen.findByText(/We sent a 6-digit code/)).toBeVisible();
    expect(sendEmailCode).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('"Verify later" closes without verifying', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Verify later' }));
    expect(onClose).toHaveBeenCalled();
    expect(verifyEmailCode).not.toHaveBeenCalled();
  });
});
