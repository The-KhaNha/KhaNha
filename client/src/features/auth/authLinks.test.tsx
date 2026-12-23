import type { ReactElement } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({
  getSupabase: () => new Promise(() => {}),
  mayHaveSession: () => false,
}));
const registerRequest = vi.hoisted(() => vi.fn());
const signInRequest = vi.hoisted(() => vi.fn());
vi.mock('../../services/auth', () => ({
  register: registerRequest,
  signIn: signInRequest,
  signOut: () => Promise.resolve(),
  fetchMe: vi.fn(),
}));
const { ApiError } = await import('../../services/api');
const { LoginPage } = await import('../../pages/Login');
const { RegisterPage } = await import('../../pages/Register');

const at = (entry: string, page: ReactElement) =>
  render(<MemoryRouter initialEntries={[entry]}>{page}</MemoryRouter>);

// A guest sent to sign in from checkout must land back at checkout, whichever of the two forms they end up using.
describe('links between sign-in and sign-up keep ?next', () => {
  it('sign-in → "Create an account"', () => {
    at('/login?next=%2Fcheckout', <LoginPage />);
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/register?next=%2Fcheckout',
    );
  });

  it('sign-up → "Already have an account? Sign in" and Back', () => {
    at('/register?next=%2Fcheckout', <RegisterPage />);
    expect(screen.getByRole('link', { name: 'Already have an account? Sign in' })).toHaveAttribute(
      'href',
      '/login?next=%2Fcheckout',
    );
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute(
      'href',
      '/login?next=%2Fcheckout',
    );
  });
});

describe('sign-up when the email is taken', () => {
  it('asks for a phone number before anything is sent', () => {
    registerRequest.mockClear();
    at('/register', <RegisterPage />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ravi Kumar' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ravi@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Please enter your phone number.')).toBeInTheDocument();
    expect(registerRequest).not.toHaveBeenCalled();
  });

  it('says so on the email field and focuses it, not in the banner', async () => {
    registerRequest.mockRejectedValueOnce(
      new ApiError(
        409,
        'EMAIL_TAKEN',
        'An account with this email already exists. Try signing in.',
        {
          field: 'email',
        },
      ),
    );
    at('/register', <RegisterPage />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ravi Kumar' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ravi@example.com' } });
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '98765 43210' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    const email = screen.getByLabelText('Email');
    await waitFor(() => expect(email).toHaveFocus());
    expect(email).toHaveAttribute('aria-invalid', 'true');
    // Once, and it is the email field's own error (not the banner at the top of the card).
    const message = 'An account with this email already exists. Try signing in.';
    expect(screen.getAllByText(message)).toHaveLength(1);
    const describedBy = email.getAttribute('aria-describedby') ?? '';
    expect(
      describedBy.split(' ').some((id) => document.getElementById(id)?.textContent === message),
    ).toBe(true);
  });
});

describe('sign-in as the way to sign up', () => {
  const type = () => {
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: ' new@example.com ' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  };
  const invalid = () => new ApiError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');

  it('names both choices in the heading when opened from checkout', () => {
    at('/login?next=%2Fcheckout', <LoginPage />);
    expect(
      screen.getByRole('heading', { name: 'Sign in or create an account to place your order' }),
    ).toBeInTheDocument();
  });

  it('names both choices when ?next is checkout with its own query', () => {
    at('/login?next=%2Fcheckout%3Fstore%3Dx', <LoginPage />);
    expect(
      screen.getByRole('heading', { name: 'Sign in or create an account to place your order' }),
    ).toBeInTheDocument();
  });

  it('keeps "Welcome back" without ?next', () => {
    at('/login', <LoginPage />);
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
  });

  it('after a wrong answer offers "New here?", saves the email for sign-up and keeps ?next', async () => {
    sessionStorage.clear();
    signInRequest.mockRejectedValueOnce(invalid());
    at('/login?next=%2Fcheckout', <LoginPage />);
    expect(screen.queryByRole('link', { name: 'New here? Create an account' })).toBeNull();
    type();
    const link = await screen.findByRole('link', { name: 'New here? Create an account' });
    expect(link).toHaveAttribute('href', '/register?next=%2Fcheckout');
    fireEvent.click(link);
    expect(JSON.parse(sessionStorage.getItem('khanha_register') ?? '{}')).toEqual({
      email: 'new@example.com',
    });
  });

  it('the sign-up form opens with that email filled in', () => {
    sessionStorage.setItem('khanha_register', JSON.stringify({ email: 'new@example.com' }));
    at('/register?next=%2Fcheckout', <RegisterPage />);
    expect(screen.getByLabelText('Email')).toHaveValue('new@example.com');
  });

  it('writes no draft before an error', () => {
    sessionStorage.clear();
    at('/login', <LoginPage />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.com' } });
    fireEvent.click(screen.getByRole('link', { name: 'Create an account' }));
    expect(sessionStorage.getItem('khanha_register')).toBeNull();
  });
});
