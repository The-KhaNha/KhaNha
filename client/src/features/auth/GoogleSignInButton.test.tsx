import type { ReactElement } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../../types/api';

vi.mock('../../lib/supabase', () => ({
  getSupabase: () => new Promise(() => {}),
  mayHaveSession: () => false,
}));
const features = vi.hoisted(() => ({ current: {} as Record<string, boolean> }));
vi.mock('../config/useConfig', () => ({ useConfig: () => ({ features: features.current }) }));
const { startGoogleSignIn, registerRequest, signIn, fetchMe, sendEmailCode } = vi.hoisted(() => ({
  startGoogleSignIn: vi.fn<() => Promise<void>>(),
  registerRequest: vi.fn(),
  signIn: vi.fn(),
  fetchMe: vi.fn<() => Promise<{ user: User }>>(),
  sendEmailCode: vi.fn<(email: string) => Promise<void>>(),
}));
vi.mock('../../services/auth', () => ({
  startGoogleSignIn,
  register: registerRequest,
  signIn,
  fetchMe,
  sendEmailCode,
  verifyEmailCode: vi.fn(),
  signOut: () => Promise.resolve(),
}));
const { ApiError } = await import('../../services/api');
const { useAuthStore } = await import('./authStore');
const { OAUTH_NEXT_KEY } = await import('./oauthNext');
const { LoginPage } = await import('../../pages/Login');
const { RegisterPage } = await import('../../pages/Register');

const at = (entry: string, page: ReactElement) =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/login" element={page} />
        <Route path="/register" element={page} />
        <Route path="/checkout" element={<p>Checkout page</p>} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  sessionStorage.clear();
  features.current = {};
  startGoogleSignIn.mockReset();
  startGoogleSignIn.mockReturnValue(new Promise(() => {}));
  useAuthStore.setState({ user: null, token: null });
});

describe('"Continue with Google"', () => {
  // A first Google sign-in creates an account: the policy is shown before it on Login too, and once on each page.
  it.each([
    ['/login', <LoginPage key="l" />],
    ['/register', <RegisterPage key="r" />],
  ] as const)('shows the privacy policy once on %s while google_sign_in is on', (path, page) => {
    features.current = { google_sign_in: true };
    at(path, page);
    expect(screen.getAllByRole('link', { name: 'Privacy policy' })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute(
      'href',
      '/legal/privacy',
    );
  });

  // Google's branding asks for its G on the button; decorative, so the button's name stays the text alone.
  it('carries the Google G beside its text, hidden from screen readers', () => {
    features.current = { google_sign_in: true };
    at('/login', <LoginPage />);
    const button = screen.getByRole('button', { name: 'Continue with Google' });
    const logo = button.querySelector('svg');
    expect(logo).toHaveAttribute('aria-hidden', 'true');
    expect(
      [...(logo?.querySelectorAll('path') ?? [])].map((path) => path.getAttribute('fill')),
    ).toEqual([
      'var(--color-google-red)',
      'var(--color-google-blue)',
      'var(--color-google-yellow)',
      'var(--color-google-green)',
    ]);
  });

  it.each([
    ['/login', <LoginPage key="l" />],
    ['/register', <RegisterPage key="r" />],
  ] as const)('is hidden on %s while google_sign_in is off', (path, page) => {
    at(path, page);
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();
  });

  it.each([
    ['/login', <LoginPage key="l" />],
    ['/register', <RegisterPage key="r" />],
  ] as const)('on %s, keeps ?next for the callback and leaves for Google', (path, page) => {
    features.current = { google_sign_in: true };
    at(`${path}?next=%2Fcheckout`, page);
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(startGoogleSignIn).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(OAUTH_NEXT_KEY)).toBe('/checkout');
  });

  it("shows a failure to leave in the page's alert", async () => {
    features.current = { google_sign_in: true };
    startGoogleSignIn.mockRejectedValueOnce(
      new ApiError(0, 'UNREACHABLE', "We couldn't reach the server."),
    );
    at('/login', <LoginPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't reach the server.");
  });
});

describe('sign-up offers the email proof before moving on', () => {
  it('opens the verify sheet, and "Verify later" goes on to ?next', async () => {
    const created: User = {
      id: 'u1',
      name: 'Ravi Kumar',
      email: 'ravi@example.com',
      emailVerified: false,
      phone: '9876543210',
      role: 'CUSTOMER',
      createdAt: '2026-11-01T00:00:00Z',
      memberships: [],
      ownedBrands: [],
    };
    registerRequest.mockResolvedValue({ user: created });
    signIn.mockResolvedValue({ access_token: 't' });
    fetchMe.mockResolvedValue({ user: created });
    sendEmailCode.mockResolvedValue(undefined);
    at('/register?next=%2Fcheckout', <RegisterPage />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ravi Kumar' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ravi@example.com' } });
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '9876543210' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('dialog', { name: 'Verify your email' })).toBeVisible();
    // The sheet sends the code once it is open: on a slow runner the dialog shows first (back-merge #350 CI).
    await waitFor(() => expect(sendEmailCode).toHaveBeenCalledWith('ravi@example.com'));
    expect(screen.queryByText('Checkout page')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Verify later' }));
    await waitFor(() => expect(screen.getByText('Checkout page')).toBeInTheDocument());
  });
});
