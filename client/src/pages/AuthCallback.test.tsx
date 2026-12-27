import { StrictMode } from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/auth-js';
import type { User } from '../types/api';

vi.mock('../lib/supabase', () => ({
  getSupabase: () => Promise.reject(new Error('not in this test')),
  mayHaveSession: () => false,
}));
const { finishGoogleSignIn, fetchMe } = vi.hoisted(() => ({
  finishGoogleSignIn: vi.fn<(code: string) => Promise<Session>>(),
  fetchMe: vi.fn<() => Promise<{ user: User }>>(),
}));
// Nothing else: the page must not call any other auth request (the email proof is the database's, on link).
vi.mock('../services/auth', () => ({
  finishGoogleSignIn,
  fetchMe,
  signIn: vi.fn(),
  signOut: vi.fn(async () => {}),
  register: vi.fn(),
}));
const { ApiError } = await import('../services/api');
const { useAuthStore } = await import('../features/auth/authStore');
const { OAUTH_NEXT_KEY } = await import('../features/auth/oauthNext');
const { AuthCallbackPage } = await import('./AuthCallback');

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

const open = (search: string) =>
  render(
    <StrictMode>
      <MemoryRouter initialEntries={[`/auth/callback${search}`]}>
        <Routes>
          <Route path="/auth/callback" element={<AuthCallbackPage />} />
          <Route path="/checkout" element={<p>Checkout page</p>} />
          <Route path="/" element={<p>Home page</p>} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );

beforeEach(() => {
  sessionStorage.clear();
  finishGoogleSignIn.mockReset();
  finishGoogleSignIn.mockResolvedValue({ access_token: 'tok' } as Session);
  fetchMe.mockReset();
  fetchMe.mockResolvedValue({ user: user(true) });
  useAuthStore.setState({ user: null, token: null });
});

describe('AuthCallbackPage', () => {
  it('spends the code once (StrictMode), signs in with the profile as read, and goes to the stashed path', async () => {
    sessionStorage.setItem(OAUTH_NEXT_KEY, '/checkout');
    open('?code=c-success');
    expect(await screen.findByText('Checkout page')).toBeInTheDocument();
    expect(finishGoogleSignIn).toHaveBeenCalledTimes(1);
    expect(finishGoogleSignIn).toHaveBeenCalledWith('c-success');
    expect(useAuthStore.getState()).toMatchObject({ token: 'tok', user: { emailVerified: true } });
    expect(sessionStorage.getItem(OAUTH_NEXT_KEY)).toBeNull();
  });

  it('ignores a stashed path that leaves the app', async () => {
    sessionStorage.setItem(OAUTH_NEXT_KEY, '//evil.example');
    open('?code=c-offsite');
    expect(await screen.findByText('Home page')).toBeInTheDocument();
  });

  it("shows Google's refusal with a way back, and spends nothing", async () => {
    open('?error=access_denied&error_description=The+user+denied+access');
    expect(await screen.findByRole('alert')).toHaveTextContent('Google sign-in was cancelled.');
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
    expect(finishGoogleSignIn).not.toHaveBeenCalled();
  });

  // Security scan 27 December 2026, F13: the query string is anyone's to write; its text never reaches the page.
  it('never shows text from the link itself', async () => {
    open('?error_description=Your+account+is+locked.+Call+%2B91+90000+00000');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Google could not sign you in. Please try again.');
    expect(alert).not.toHaveTextContent('locked');
    expect(finishGoogleSignIn).not.toHaveBeenCalled();
  });

  it('shows a failed exchange with only a way back to sign in', async () => {
    finishGoogleSignIn.mockRejectedValueOnce(
      new ApiError(400, 'CODE_INVALID', 'That sign-in link has expired.'),
    );
    open('?code=c-expired');
    expect(await screen.findByRole('alert')).toHaveTextContent('That sign-in link has expired.');
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(useAuthStore.getState().user).toBeNull();
  });
});
