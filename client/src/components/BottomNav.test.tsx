import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PickerEntry } from '../features/manage/manageRules';
import type { User } from '../types/api';

const state = vi.hoisted(() => ({ user: null as User | null, entries: [] as PickerEntry[] }));
vi.mock('../features/manage/useStoreEntries', () => ({
  useStoreEntries: () => ({ user: state.user, entries: state.entries }),
}));
const { BottomNav } = await import('./BottomNav');

const entry = (slug: string): PickerEntry => ({
  id: slug,
  slug,
  name: slug,
  note: null,
  group: null,
  brandId: null,
  isTemplate: false,
});
const member = (slug: string, role: 'MANAGER' | 'STAFF') => ({
  storeId: slug,
  storeSlug: slug,
  storeName: slug,
  role,
});
const setUser = (memberships: User['memberships']) => {
  state.user = {
    id: 'u',
    name: 'U',
    email: 'u@x.test',
    emailVerified: true,
    phone: null,
    role: 'CUSTOMER',
    createdAt: '',
    memberships,
    ownedBrands: [],
  };
  state.entries = memberships.map((m) => entry(m.storeSlug));
};
const at = (path: string, section: 'customer' | 'staff' | 'admin') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <BottomNav section={section} />
    </MemoryRouter>,
  );
const hrefs = () => screen.getAllByRole('link').map((a) => a.getAttribute('href'));

beforeEach(() => sessionStorage.clear());

describe('BottomNav by section', () => {
  it('keeps the customer tabs', () => {
    at('/profile', 'customer');
    expect(hrefs()).toEqual(['/', '/orders', '/profile']);
  });

  it('has no tabs in the admin section', () => {
    at('/profile', 'admin');
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('staff: Home, the store board and Manage for a manager, never a customer path', () => {
    setUser([member('a', 'MANAGER')]);
    at('/profile', 'staff');
    expect(hrefs()).toEqual(['/staff', '/staff/a', '/staff/a/manage/hours']);
  });

  it("staff: Manage stays highlighted on every one of Manage's tabs, not only its first", () => {
    setUser([member('a', 'MANAGER')]);
    at('/staff/a/manage/team', 'staff');
    expect(screen.getByRole('link', { name: 'Manage' })).toHaveClass('text-brand-600');
    expect(screen.getByRole('link', { name: 'Orders' })).not.toHaveClass('text-brand-600');
    expect(screen.getByRole('link', { name: 'Manage' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Orders' })).not.toHaveAttribute('aria-current');
  });

  it('staff: a STAFF member has no Manage tab', () => {
    setUser([member('a', 'STAFF')]);
    at('/staff', 'staff');
    expect(screen.queryByRole('link', { name: 'Manage' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Orders' })).toHaveAttribute('href', '/staff/a');
  });

  it('staff: Orders follows the store in the URL, then the last one opened', () => {
    setUser([member('a', 'STAFF'), member('b', 'STAFF')]);
    const first = at('/staff/b/manage/hours', 'staff');
    expect(screen.getByRole('link', { name: 'Orders' })).toHaveAttribute('href', '/staff/b');
    first.unmount();
    at('/profile', 'staff');
    expect(screen.getByRole('link', { name: 'Orders' })).toHaveAttribute('href', '/staff/b');
  });

  it('staff: with several stores and none opened, Orders opens the first board, never a second Home', () => {
    sessionStorage.clear();
    setUser([member('a', 'STAFF'), member('b', 'STAFF')]);
    at('/profile', 'staff');
    expect(screen.getByRole('link', { name: 'Orders' })).toHaveAttribute('href', '/staff/a');
    const hrefs = screen.getAllByRole('link').map((l) => l.getAttribute('href'));
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});
