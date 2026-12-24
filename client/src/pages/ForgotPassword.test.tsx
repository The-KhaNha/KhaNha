import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../types/api';

vi.mock('../lib/supabase', () => ({
  getSupabase: () => new Promise(() => {}),
  mayHaveSession: () => false,
}));
const requestPasswordReset = vi.hoisted(() => vi.fn());
const verifyResetCode = vi.hoisted(() => vi.fn());
// The proved code's handle (services/auth.ts PasswordReset).
const setPassword = vi.hoisted(() => vi.fn());
const endReset = vi.hoisted(() => vi.fn());
const signIn = vi.hoisted(() => vi.fn());
const fetchMe = vi.hoisted(() => vi.fn());
vi.mock('../services/auth', () => ({
  requestPasswordReset,
  verifyResetCode,
  signIn,
  fetchMe,
  register: vi.fn(),
  signOut: () => Promise.resolve(),
}));
const { ApiError } = await import('../services/api');
const { useAuthStore } = await import('../features/auth/authStore');
const { ForgotPasswordPage } = await import('./ForgotPassword');
const { LoginPage } = await import('./Login');

function Where() {
  const { pathname, search } = useLocation();
  return <p>at {pathname + search}</p>;
}

function at(entry: string | { pathname: string; search?: string; state?: unknown }) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

const customer = {
  id: 'u1',
  name: 'Ravi',
  email: 'ravi@example.com',
  emailVerified: true,
  phone: '9876543210',
  role: 'CUSTOMER',
  createdAt: '2026-12-18T00:00:00Z',
  memberships: [],
  ownedBrands: [],
} satisfies User;

async function sendCodeTo(email: string) {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
  await screen.findByText('Check your email');
}

async function proveCode(code = '123456') {
  fireEvent.change(screen.getByLabelText('Code'), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
  await screen.findByText('Choose a new password');
}

function choosePassword(password = 'newpass1') {
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Set password and sign in' }));
}

describe('forgot password', () => {
  beforeEach(() => {
    for (const fn of [
      requestPasswordReset,
      verifyResetCode,
      setPassword,
      endReset,
      signIn,
      fetchMe,
    ])
      fn.mockReset();
    requestPasswordReset.mockResolvedValue(undefined);
    verifyResetCode.mockResolvedValue({ setPassword, end: endReset });
    setPassword.mockResolvedValue(undefined);
    useAuthStore.setState({ user: null, token: null });
    sessionStorage.clear();
  });

  // The phone's mail app often reloads this tab: the code step must come back, with the address, so the emailed code
  // can still be typed (/break, 23 December 2026). Only the address is kept, never the code or a password.
  // Review of PR 348: a signed-in person's sign-in keeps the user, so the auth store's clearing may not run; the spent
  // code's step must not come back on the next visit.
  it('a reset that signed in leaves no code step behind', async () => {
    signIn.mockResolvedValue({ access_token: 'token' });
    fetchMe.mockResolvedValue({ user: customer });
    // Signed in already, so the store's own clearing (on the signed-out to signed-in change) does not run.
    useAuthStore.setState({ user: customer, token: 'earlier' });
    at('/forgot-password');
    await sendCodeTo('ravi@example.com');
    await proveCode();
    choosePassword();
    await waitFor(() => expect(setPassword).toHaveBeenCalled());
    expect(await screen.findByText(/^at \//)).toBeInTheDocument();
    expect(JSON.stringify(sessionStorage)).not.toContain('ravi@example.com');
  });

  it('a reload on the code step keeps the step and the address', async () => {
    const { unmount } = at('/forgot-password');
    await sendCodeTo('ravi@example.com');
    unmount();
    at('/forgot-password');
    expect(await screen.findByText('Check your email')).toBeInTheDocument();
    expect(screen.getByText(/ravi@example\.com/)).toBeInTheDocument();
    expect(JSON.stringify(sessionStorage)).not.toMatch(/123456/);
    await proveCode();
    expect(verifyResetCode).toHaveBeenCalledWith('ravi@example.com', '123456');
  });
  it('Login links to it, keeping ?next', () => {
    at('/login?next=%2Fcheckout');
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute(
      'href',
      '/forgot-password?next=%2Fcheckout',
    );
  });

  it('starts with the email typed on Login, handed over in router state', () => {
    at({ pathname: '/forgot-password', state: { email: 'ravi@example.com' } });
    expect(screen.getByLabelText('Email')).toHaveValue('ravi@example.com');
  });

  // Supabase answers alike for an address no account uses; the page must not tell the two apart either.
  it('sends the code and says "if an account uses" it, never whether one does', async () => {
    at('/forgot-password');
    await sendCodeTo(' ravi@example.com ');
    expect(requestPasswordReset).toHaveBeenCalledWith('ravi@example.com');
    expect(screen.getByText(/If an account uses ravi@example\.com/)).toBeInTheDocument();
  });

  // The user, 22 December 2026: the code is proved first, and only then is a new password asked for.
  it('asks for the code alone first, and checks it before anything is sent', async () => {
    at('/forgot-password');
    await sendCodeTo('ravi@example.com');
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '12a' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
    expect(screen.getByText('The code is digits only.')).toBeInTheDocument();
    expect(verifyResetCode).not.toHaveBeenCalled();
  });

  it('a wrong code is said on the code field, before any password is typed', async () => {
    verifyResetCode.mockRejectedValue(
      new ApiError(400, 'CODE_INVALID', 'That code is wrong or has expired.'),
    );
    at('/forgot-password');
    await sendCodeTo('ravi@example.com');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
    expect(await screen.findByText('That code is wrong or has expired.')).toBeInTheDocument();
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument();
  });

  it('once the code is proved, asks for the password and checks it before setting it', async () => {
    at('/forgot-password');
    await sendCodeTo('ravi@example.com');
    await proveCode(' 123456 ');
    expect(verifyResetCode).toHaveBeenCalledWith('ravi@example.com', '123456');
    expect(screen.queryByLabelText('Code')).not.toBeInTheDocument();
    choosePassword('123');
    expect(screen.getByText(/Use at least/)).toBeInTheDocument();
    expect(setPassword).not.toHaveBeenCalled();
  });

  it('sets the password on the proved code, signs in with it and goes on to ?next', async () => {
    signIn.mockResolvedValue({ access_token: 'token' });
    fetchMe.mockResolvedValue({ user: customer });
    at('/forgot-password?next=%2Fcheckout');
    await sendCodeTo('ravi@example.com');
    await proveCode();
    choosePassword();
    await waitFor(() => expect(screen.getByText('at /checkout')).toBeInTheDocument());
    expect(setPassword).toHaveBeenCalledWith('newpass1');
    expect(signIn).toHaveBeenCalledWith('ravi@example.com', 'newpass1');
  });

  // The code was spent when it was proved: a refused password is tried again on it, never with a new code.
  it('a password the server refuses is said, and another is tried on the same code', async () => {
    setPassword
      .mockRejectedValueOnce(
        new ApiError(400, 'SAME_PASSWORD', 'Choose a password you have not used here.'),
      )
      .mockResolvedValue(undefined);
    signIn.mockResolvedValue({ access_token: 'token' });
    fetchMe.mockResolvedValue({ user: customer });
    at('/forgot-password?next=%2Fcheckout');
    await sendCodeTo('ravi@example.com');
    await proveCode();
    choosePassword('oldpass1');
    expect(
      await screen.findByText('Choose a password you have not used here.'),
    ).toBeInTheDocument();
    choosePassword('newpass1');
    await waitFor(() => expect(screen.getByText('at /checkout')).toBeInTheDocument());
    expect(verifyResetCode).toHaveBeenCalledTimes(1);
    expect(setPassword).toHaveBeenCalledTimes(2);
  });

  // The code is spent by then: sending it again could only fail, while the password it set waits unused.
  it('a sign-in that fails after the password is set is retried alone', async () => {
    signIn
      .mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', "We couldn't reach the server."))
      .mockResolvedValue({ access_token: 'token' });
    fetchMe.mockResolvedValue({ user: customer });
    at('/forgot-password?next=%2Fcheckout');
    await sendCodeTo('ravi@example.com');
    await proveCode();
    choosePassword();
    expect(
      await screen.findByText(/Your new password is set, but signing in failed/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByText('at /checkout')).toBeInTheDocument());
    expect(setPassword).toHaveBeenCalledTimes(1);
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  // Left open, the proved code's session would still be live on the server.
  it('starting again, or leaving the page, ends the proved code', async () => {
    const { unmount } = at('/forgot-password');
    await sendCodeTo('ravi@example.com');
    await proveCode();
    fireEvent.click(screen.getByRole('button', { name: 'Start again with a new code' }));
    expect(await screen.findByText('Forgot your password?')).toBeInTheDocument();
    expect(endReset).toHaveBeenCalledTimes(1);
    await sendCodeTo('ravi@example.com');
    await proveCode();
    unmount();
    expect(endReset).toHaveBeenCalledTimes(2);
  });

  // "Back to sign in" stays open while the code is checked: a code proved after the page went is ended, not kept.
  it('a code proved after the page is left is ended', async () => {
    let prove: (handle: {
      setPassword: typeof setPassword;
      end: typeof endReset;
    }) => void = () => {};
    verifyResetCode.mockReturnValueOnce(new Promise((resolve) => (prove = resolve)));
    const { unmount } = at('/forgot-password');
    await sendCodeTo('ravi@example.com');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
    await waitFor(() => expect(verifyResetCode).toHaveBeenCalled());
    unmount();
    prove({ setPassword, end: endReset });
    await waitFor(() => expect(endReset).toHaveBeenCalledTimes(1));
  });

  // The "your password was changed" email links here, and the device that reads it may still be signed in.
  it('a signed-in person can still reset their password', () => {
    useAuthStore.setState({ user: customer, token: 'token' });
    at('/forgot-password');
    expect(screen.getByText('Forgot your password?')).toBeInTheDocument();
  });

  // What was sent is what the reset uses: an edit meanwhile would make a later sign-in try other values.
  it('locks the code while it is checked, and the password while it is set', async () => {
    verifyResetCode.mockReturnValueOnce(new Promise(() => {}));
    at('/forgot-password');
    await sendCodeTo('ravi@example.com');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
    await waitFor(() => expect(screen.getByLabelText('Code')).toBeDisabled());
  });

  it('locks the password while it is being set', async () => {
    setPassword.mockReturnValue(new Promise(() => {}));
    at('/forgot-password');
    await sendCodeTo('ravi@example.com');
    await proveCode();
    choosePassword();
    await waitFor(() => expect(screen.getByLabelText('New password')).toBeDisabled());
  });
});
