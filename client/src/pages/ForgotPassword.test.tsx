import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../types/api';

vi.mock('../lib/supabase', () => ({
  getSupabase: () => new Promise(() => {}),
  mayHaveSession: () => false,
}));
const requestPasswordReset = vi.hoisted(() => vi.fn());
const resetPassword = vi.hoisted(() => vi.fn());
const signIn = vi.hoisted(() => vi.fn());
const fetchMe = vi.hoisted(() => vi.fn());
vi.mock('../services/auth', () => ({
  requestPasswordReset,
  resetPassword,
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

describe('forgot password', () => {
  beforeEach(() => {
    for (const fn of [requestPasswordReset, resetPassword, signIn, fetchMe]) fn.mockReset();
    requestPasswordReset.mockResolvedValue(undefined);
    useAuthStore.setState({ user: null, token: null });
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

  it('checks the code and the password before anything is sent', async () => {
    at('/forgot-password');
    await sendCodeTo('ravi@example.com');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '12a' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set password and sign in' }));
    expect(screen.getByText('The code is digits only.')).toBeInTheDocument();
    expect(screen.getByText(/Use at least/)).toBeInTheDocument();
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it('a wrong code is said on the code field', async () => {
    resetPassword.mockRejectedValue(
      new ApiError(400, 'CODE_INVALID', 'That code is wrong or has expired.'),
    );
    at('/forgot-password');
    await sendCodeTo('ravi@example.com');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '000000' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'newpass1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set password and sign in' }));
    expect(await screen.findByText('That code is wrong or has expired.')).toBeInTheDocument();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('sets the password, signs in with it and goes on to ?next', async () => {
    resetPassword.mockResolvedValue(undefined);
    signIn.mockResolvedValue({ access_token: 'token' });
    fetchMe.mockResolvedValue({ user: customer });
    at('/forgot-password?next=%2Fcheckout');
    await sendCodeTo('ravi@example.com');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: ' 123456 ' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'newpass1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set password and sign in' }));
    await waitFor(() => expect(screen.getByText('at /checkout')).toBeInTheDocument());
    expect(resetPassword).toHaveBeenCalledWith('ravi@example.com', '123456', 'newpass1');
    expect(signIn).toHaveBeenCalledWith('ravi@example.com', 'newpass1');
  });

  // The code is spent by then: sending it again could only fail, while the password it set waits unused.
  it('a sign-in that fails after the password is set is retried alone', async () => {
    resetPassword.mockResolvedValue(undefined);
    signIn
      .mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', "We couldn't reach the server."))
      .mockResolvedValue({ access_token: 'token' });
    fetchMe.mockResolvedValue({ user: customer });
    at('/forgot-password?next=%2Fcheckout');
    await sendCodeTo('ravi@example.com');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'newpass1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set password and sign in' }));
    expect(
      await screen.findByText(/Your new password is set, but signing in failed/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByText('at /checkout')).toBeInTheDocument());
    expect(resetPassword).toHaveBeenCalledTimes(1);
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  // The "your password was changed" email links here, and the device that reads it may still be signed in.
  it('a signed-in person can still reset their password', () => {
    useAuthStore.setState({ user: customer, token: 'token' });
    at('/forgot-password');
    expect(screen.getByText('Forgot your password?')).toBeInTheDocument();
  });

  // What was sent is what the reset uses: an edit meanwhile would make a later sign-in try other values.
  it('locks the code and the password while the reset is on its way', async () => {
    resetPassword.mockReturnValue(new Promise(() => {}));
    at('/forgot-password');
    await sendCodeTo('ravi@example.com');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'newpass1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set password and sign in' }));
    await waitFor(() => expect(screen.getByLabelText('Code')).toBeDisabled());
    expect(screen.getByLabelText('New password')).toBeDisabled();
  });
});
