import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import type { User } from '../types/api';

vi.mock('../lib/supabase', () => ({
  getSupabase: () => Promise.reject(new Error('not in this test')),
  mayHaveSession: () => false,
}));
const { finishGoogleSignIn, markEmailVerified, fetchMe } = vi.hoisted(() => ({
  finishGoogleSignIn: vi.fn<(code: string) => Promise<Session>>(),
  markEmailVerified: vi.fn<() => Promise<{ user: User }>>(),
  fetchMe: vi.fn<() => Promise<{ user: User }>>(),
}));
vi.mock('../services/auth', () => ({
  finishGoogleSignIn,
  markEmailVerified,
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
  markEmailVerified.mockReset();
  markEmailVerified.mockResolvedValue({ user: user(true) });
  fetchMe.mockReset();
  fetchMe.mockResolvedValue({ user: user(false) });
  useAuthStore.setState({ user: null, token: null });
});

describe('AuthCallbackPage', () => {
  it('spends the code once (StrictMode), signs in, marks the email and goes to the stashed path', async () => {
    sessionStorage.setItem(OAUTH_NEXT_KEY, '/checkout');
    open('?code=c-success');
    expect(await screen.findByText('Checkout page')).toBeInTheDocument();
    expect(finishGoogleSignIn).toHaveBeenCalledTimes(1);
    expect(finishGoogleSignIn).toHaveBeenCalledWith('c-success');
    expect(markEmailVerified).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState()).toMatchObject({ token: 'tok', user: { emailVerified: true } });
    expect(sessionStorage.getItem(OAUTH_NEXT_KEY)).toBeNull();
  });

  it('ignores a stashed path that leaves the app', async () => {
    sessionStorage.setItem(OAUTH_NEXT_KEY, '//evil.example');
    open('?code=c-offsite');
    expect(await screen.findByText('Home page')).toBeInTheDocument();
  });

  it('carries on unverified when Google did not vouch for the address', async () => {
    markEmailVerified.mockRejectedValueOnce(
      new ApiError(403, 'EMAIL_PROOF_INVALID', 'That proof is not for this email.'),
    );
    open('?code=c-noproof');
    expect(await screen.findByText('Home page')).toBeInTheDocument();
    expect(useAuthStore.getState().user?.emailVerified).toBe(false);
  });

  it("shows Google's refusal with a way back, and spends nothing", async () => {
    open('?error=access_denied&error_description=The+user+denied+access');
    expect(await screen.findByRole('alert')).toHaveTextContent('The user denied access');
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
    expect(finishGoogleSignIn).not.toHaveBeenCalled();
  });

  it('retries only the proof step when it fails, without spending the code again', async () => {
    markEmailVerified.mockRejectedValueOnce(
      new ApiError(0, 'UNREACHABLE', "We couldn't reach the server."),
    );
    open('?code=c-retry');
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't reach the server.");
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Home page')).toBeInTheDocument();
    expect(finishGoogleSignIn).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(markEmailVerified).toHaveBeenCalledTimes(2));
  });
});
