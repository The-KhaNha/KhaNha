import { tr } from './lib/i18n';
import { matchPath } from 'react-router-dom';
import type { TopBarTone } from './components/TopBar';
import { APP_TITLE } from './config/app';

/**
 * Which chrome (top bar, bottom nav, cart) each route gets, and its title. Read by App's shell. The section (customer,
 * staff, admin: lib/hosts.ts `currentSection`) then decides what the nav holds and whether the cart shows: `bottomNav`
 * here means "this page has the section's tabs" (the admin section has none).
 */
interface ShellConfig {
  /** The page's name: the tab title and what a screen reader hears on arrival. Required, so no route ships untitled. */
  title: string;
  /** null hides the TopBar entirely. No title = wordmark. */
  topBar: { title?: string; backTo?: string; tone?: TopBarTone } | null;
  bottomNav: boolean;
  cartButton: boolean;
  cartBar: boolean;
  /** 'column' = centred phone-width column; 'full' = the page owns its layout. */
  layout: 'column' | 'full';
  /** Desktop column width. 'wide' gives the menu's two-column food grid room so titles don't truncate. */
  width?: 'default' | 'wide';
}

const column: Pick<ShellConfig, 'bottomNav' | 'cartButton' | 'cartBar' | 'layout'> = {
  bottomNav: true,
  cartButton: true,
  cartBar: false,
  layout: 'column',
};

/** The page owns the whole screen: no top bar, bottom nav or cart. */
const fullScreen: Omit<ShellConfig, 'title'> = {
  topBar: null,
  bottomNav: false,
  cartButton: false,
  cartBar: false,
  layout: 'full',
};

const SHELL_BY_ROUTE: { pattern: string; config: ShellConfig }[] = [
  {
    pattern: '/',
    config: { ...column, title: APP_TITLE, topBar: { tone: 'brand' }, cartBar: true },
  },
  {
    pattern: '/s/:storeSlug',
    config: { ...column, title: APP_TITLE, topBar: { tone: 'brand' }, cartBar: true },
  },
  {
    pattern: '/s/:storeSlug/menu',
    config: {
      ...column,
      title: 'Menu',
      topBar: { title: 'Menu', backTo: '/' },
      cartBar: true,
      width: 'wide',
    },
  },
  {
    pattern: '/cart',
    config: {
      ...column,
      title: 'Your cart',
      topBar: { title: 'Your cart', backTo: '/' },
      cartButton: false,
    },
  },
  {
    pattern: '/checkout',
    config: {
      ...column,
      title: 'Checkout',
      topBar: { title: 'Checkout', backTo: '/cart' },
      cartButton: false,
    },
  },
  {
    pattern: '/orders',
    config: { ...column, title: 'Your orders', topBar: { title: 'Your orders', backTo: '/' } },
  },
  {
    pattern: '/orders/:id',
    config: {
      ...column,
      title: 'Order details',
      topBar: { title: 'Order details', backTo: '/orders' },
    },
  },
  {
    pattern: '/notifications',
    config: {
      ...column,
      title: 'Notifications',
      topBar: { title: 'Notifications', backTo: '/profile' },
    },
  },
  {
    pattern: '/policies',
    config: { ...column, title: 'Policies', topBar: { title: 'Policies', backTo: '/' } },
  },
  {
    pattern: '/legal/terms',
    config: { ...column, title: 'Terms of use', topBar: { title: 'Terms of use', backTo: '/' } },
  },
  {
    pattern: '/legal/privacy',
    config: {
      ...column,
      title: 'Privacy policy',
      topBar: { title: 'Privacy policy', backTo: '/' },
    },
  },
  {
    pattern: '/profile',
    config: { ...column, title: 'Profile', topBar: { title: 'Profile', backTo: '/' } },
  },
  {
    pattern: '/admin',
    config: {
      ...column,
      title: 'Site settings',
      topBar: { title: 'Admin', backTo: '/profile' },
      cartButton: false,
      // The operator's page: the customer tabs do not apply to it, and the form gets the height.
      bottomNav: false,
    },
  },
  // The management area: the owner's and managers' pages, with no customer tabs or cart.
  {
    pattern: '/staff/:storeSlug/manage/*',
    config: {
      ...column,
      title: tr('Manage store'),
      topBar: { title: tr('Manage'), backTo: '/profile' },
      cartButton: false,
      bottomNav: true,
    },
  },
  { pattern: '/login', config: { ...fullScreen, title: 'Sign in' } },
  { pattern: '/register', config: { ...fullScreen, title: 'Create your account' } },
  { pattern: '/forgot-password', config: { ...fullScreen, title: 'Forgot password' } },
  { pattern: '/auth/callback', config: { ...fullScreen, title: 'Signing in' } },
  { pattern: '/join', config: { ...fullScreen, title: 'Join the team' } },
  { pattern: '/join/owner', config: { ...fullScreen, title: 'Set up your restaurant' } },
  // A TV on the wall: no top bar, tabs or cart.
  { pattern: '/display/:storeSlug', config: { ...fullScreen, title: 'Now serving' } },
  // The selector: the shell's own top bar, like Manage.
  {
    pattern: '/staff',
    config: {
      ...column,
      title: tr('Your stores'),
      topBar: { title: tr('Your stores'), backTo: '/profile' },
      cartButton: false,
      bottomNav: true,
    },
  },
  { pattern: '/staff/:storeSlug', config: { ...fullScreen, title: tr('Staff board') } },
];

const NOT_FOUND_SHELL: ShellConfig = {
  ...column,
  title: tr('Page not found'),
  topBar: { title: tr('Not found'), backTo: '/' },
  cartButton: false,
};

/** The tab title for a page's name. */
export function documentTitle(title: string): string {
  return title === APP_TITLE ? APP_TITLE : `${title} · ${APP_TITLE}`;
}

export function getShellConfig(pathname: string): ShellConfig {
  for (const { pattern, config } of SHELL_BY_ROUTE) {
    if (matchPath({ path: pattern, end: true }, pathname)) return config;
  }
  return NOT_FOUND_SHELL;
}
