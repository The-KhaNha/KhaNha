import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { crashShell, reportingConfig, reportError, setSamplePercent } = vi.hoisted(() => ({
  crashShell: { enabled: false },
  reportingConfig: { ready: true, samplePercent: 100 },
  reportError: vi.fn(),
  setSamplePercent: vi.fn(),
}));
// Reading a malformed config (clientErrors: null) crashes its reader, as a real one did before useConfig's merge.
const crashConfig = vi.hoisted(() => ({ enabled: false }));
vi.mock('./lib/errorReporter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/errorReporter')>()),
  reportError,
  setSamplePercent,
}));
vi.mock('./features/config/useConfig', async () => {
  const { CONFIG_FALLBACK } = await import('./features/config/fallbacks');
  return {
    useConfig: () => ({
      ...CONFIG_FALLBACK,
      serverVersion: reportingConfig.ready ? '0.0.0' : 'unknown',
      clientErrors: crashConfig.enabled ? null : { samplePercent: reportingConfig.samplePercent },
    }),
  };
});
vi.mock('./components/TopBar', async (importOriginal) => {
  const { TopBar } = await importOriginal<typeof import('./components/TopBar')>();
  return {
    TopBar: (props: Parameters<typeof TopBar>[0]) => {
      if (crashShell.enabled) throw new Error('Shell crashed');
      return <TopBar {...props} />;
    },
  };
});

vi.mock('./lib/supabase', () => ({
  getSupabase: () => new Promise(() => {}),
  mayHaveSession: () => false,
}));

const { default: App } = await import('./App');
const { useAuthStore } = await import('./features/auth/authStore');
const { useLang } = await import('./lib/i18n');
const { getShellConfig } = await import('./appShell');

function go(path: string) {
  act(() => {
    window.history.pushState({}, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
}

describe('App shell on navigation', () => {
  beforeEach(() => {
    reportingConfig.ready = true;
    reportingConfig.samplePercent = 100;
    window.scrollTo = vi.fn() as typeof window.scrollTo;
    window.history.pushState({}, '', '/nowhere');
  });

  it('does not enable startup reporting from fallback config before a delayed zero-percent setting arrives', () => {
    reportingConfig.ready = false;
    setSamplePercent.mockClear();
    const { rerender } = render(<App />);
    expect(setSamplePercent).not.toHaveBeenCalled();
    reportingConfig.ready = true;
    reportingConfig.samplePercent = 0;
    rerender(<App />);
    expect(setSamplePercent).toHaveBeenCalledExactlyOnceWith(0);
  });

  it.each(['/menu', '/manage', '/manage/cafe/hours'])('%s lands on the not-found page', (path) => {
    go(path);
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('catches a shell crash and still configures reporting', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const preventError = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener('error', preventError);
    crashShell.enabled = true;
    reportError.mockClear();
    setSamplePercent.mockClear();
    try {
      render(<App />);
      expect(screen.getByText('Something went wrong')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
      expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), 'render');
      expect(setSamplePercent).toHaveBeenCalledWith(100);
    } finally {
      crashShell.enabled = false;
      window.removeEventListener('error', preventError);
    }
  });

  // Read above the app boundary, a malformed config once left a blank white page. Its boundary has no UI to replace:
  // it reports the crash and renders nothing, so the working shell is not topped by an error block.
  it('catches a crash while reading the config, reports it, and renders only the shell', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const preventError = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener('error', preventError);
    crashConfig.enabled = true;
    reportError.mockClear();
    try {
      render(<App />);
      expect(screen.queryByText('Something went wrong')).toBeNull();
      expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), 'render');
      expect(screen.getAllByText('Page not found').length).toBeGreaterThan(0);
    } finally {
      crashConfig.enabled = false;
      window.removeEventListener('error', preventError);
    }
  });

  it('titles the tab after the page, announces it, and moves focus only after the first page', async () => {
    render(<App />);
    expect(document.title).toBe('Page not found · Food Pickup');
    expect(document.body).toHaveFocus();

    go('/also-nowhere');
    expect(screen.getAllByText('Page not found').length).toBeGreaterThan(0);
    const live = document.querySelector('[aria-live="polite"]');
    expect(live).toHaveTextContent('Page not found');
    expect(live?.parentElement).toHaveFocus();
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('uses the bare app name as the title on the home page', () => {
    window.history.pushState({}, '', '/');
    render(<App />);
    expect(document.title).toBe('Food Pickup');
  });
});

afterEach(() => vi.restoreAllMocks());

describe('shell by route', () => {
  it('the customer tabs show on customer screens and never on the operator ones', () => {
    for (const path of ['/', '/s/cafe', '/s/cafe/menu', '/orders', '/orders/o1', '/profile'])
      expect(getShellConfig(path).bottomNav, path).toBe(true);
    expect(getShellConfig('/admin').bottomNav).toBe(false);
    // The staff pages carry the staff tabs (BottomNav picks them by section).
    for (const path of ['/staff', '/staff/a/manage/hours'])
      expect(getShellConfig(path).bottomNav, path).toBe(true);
  });

  // Staff pick their language in the bar; a customer or an admin has nothing to pick.
  it('offers the language switch on the staff pages and nowhere else', () => {
    window.scrollTo = vi.fn() as typeof window.scrollTo;
    // Signed in: the staff routes send an anonymous visitor to the sign-in page, which has no bar.
    useAuthStore.setState({
      token: 't',
      user: {
        id: 'u1',
        email: 'a@example.com',
        emailVerified: true,
        name: 'Asha',
        phone: null,
        role: 'ADMIN',
        createdAt: '2026-09-28T00:00:00.000Z',
        memberships: [],
        ownedBrands: [],
      },
    });
    try {
      for (const [path, offered] of [
        ['/staff', true],
        ['/staff/a/manage/hours', true],
        ['/', false],
        ['/admin', false],
      ] as const) {
        go(path);
        const view = render(<App />);
        expect(!!screen.queryByRole('group', { name: 'Language / भाषा' }), path).toBe(offered);
        view.unmount();
      }
    } finally {
      useAuthStore.setState({ token: null, user: null });
    }
  });

  // The top bar, the tabs, the tab title and its announcement belong to the staff section too, not just the page.
  // CodeRabbit on #260: the full-screen board returned before the shell's provider, so a failure bar that replaces the
  // board's own gate (its chunk failed) read the default English.
  it('provides the language on the full-screen board too, and not on a full-screen customer page', async () => {
    window.scrollTo = vi.fn() as typeof window.scrollTo;
    const { loadCatalog } = await import('./lib/i18n');
    await loadCatalog('hi');
    useLang.setState({ lang: 'hi' });
    // A member of the store, so the route renders instead of redirecting to sign-in.
    useAuthStore.setState({
      token: 't',
      user: {
        id: 'u1',
        email: 's@example.com',
        emailVerified: true,
        name: 'Sam',
        phone: null,
        role: 'CUSTOMER',
        createdAt: '2026-09-28T00:00:00.000Z',
        memberships: [
          { storeId: 's1', storeSlug: 'campus-cafe', storeName: 'Campus Cafe', role: 'STAFF' },
        ],
        ownedBrands: [],
      },
    });
    try {
      go('/staff/campus-cafe');
      const board = render(<App />);
      // Right after render the board's chunk is still loading: only the shell's wrapper can carry the language.
      expect(board.container.querySelector('[lang="hi"]')).not.toBeNull();
      board.unmount();
      go('/login');
      const login = render(<App />);
      expect(login.container.querySelector('[lang="hi"]')).toBeNull();
    } finally {
      useLang.setState({ lang: 'en' });
      useAuthStore.setState({ token: null, user: null });
    }
  });

  it('puts the staff chrome in Hindi, and a customer page on the same device stays English', async () => {
    window.scrollTo = vi.fn() as typeof window.scrollTo;
    useAuthStore.setState({
      token: 't',
      user: {
        id: 'u1',
        email: 'a@example.com',
        emailVerified: true,
        name: 'Asha',
        phone: null,
        role: 'ADMIN',
        createdAt: '2026-09-28T00:00:00.000Z',
        memberships: [],
        ownedBrands: [],
      },
    });
    useLang.setState({ lang: 'hi' });
    try {
      go('/staff');
      const view = render(<App />);
      expect(await screen.findByRole('link', { name: 'होम' })).toBeInTheDocument();
      expect(screen.getByRole('navigation', { name: 'मुख्य' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'आपके स्टोर' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'वापस' })).toBeInTheDocument();
      // The top bar's own Profile link, not only the board header's and the tabs'.
      expect(screen.getByRole('link', { name: 'प्रोफ़ाइल' })).toBeInTheDocument();
      expect(document.title).toBe('आपके स्टोर · Food Pickup');
      view.unmount();

      // A staff path that matches no page: the bar and the page both say so in Hindi.
      go('/staff/nope/nothing');
      const missing = render(<App />);
      expect(await screen.findByRole('heading', { name: 'नहीं मिला' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'पेज नहीं मिला' })).toBeInTheDocument();
      missing.unmount();

      go('/orders');
      render(<App />);
      expect(await screen.findByRole('link', { name: 'Home' })).toBeInTheDocument();
      expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
      expect(document.title).toBe('Your orders · Food Pickup');
    } finally {
      useAuthStore.setState({ token: null, user: null });
      useLang.setState({ lang: 'en' });
    }
  });

  it('has no shell for the retired /menu and /manage paths, and the cart goes back to the store list', () => {
    expect(getShellConfig('/cart').topBar?.backTo).toBe('/');
    for (const path of ['/menu', '/manage', '/manage/cafe/hours'])
      expect(getShellConfig(path).title, path).toBe(getShellConfig('/nowhere').title);
  });
});
