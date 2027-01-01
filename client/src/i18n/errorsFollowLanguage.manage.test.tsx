import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadCatalog } from '../lib/i18n';
import { followsTheSwitch, mountSwitchable } from '../test/langSwitch';
import type { ManagedMenuItem, ManagedStore, User } from '../types/api';

/* The manage pages' errors follow a language switch too (see errorsFollowLanguage.test.tsx). */

const api = vi.hoisted(() => ({
  updateStoreProfile: vi.fn(),
  openBranch: vi.fn(),
  fetchManagedHours: vi.fn(),
  fetchMyBrands: vi.fn(),
  saveStoreHours: vi.fn(),
  deleteScheduleException: vi.fn(),
  fetchStoreSettings: vi.fn(),
  updateStoreSettings: vi.fn(),
  fetchTeam: vi.fn(),
  createInvite: vi.fn(),
  fetchManagedMenu: vi.fn(),
  updateMenuItem: vi.fn(),
  fetchStock: vi.fn(),
}));
vi.mock('../services/manageStores', () => ({
  updateStoreProfile: api.updateStoreProfile,
  openBranch: api.openBranch,
  fetchManagedHours: api.fetchManagedHours,
  fetchMyBrands: api.fetchMyBrands,
}));
vi.mock('../services/stores', () => ({
  saveStoreHours: api.saveStoreHours,
  createScheduleException: vi.fn(),
  deleteScheduleException: api.deleteScheduleException,
}));
vi.mock('../services/manage', () => ({
  fetchStoreSettings: api.fetchStoreSettings,
  updateStoreSettings: api.updateStoreSettings,
  fetchTeam: api.fetchTeam,
  createInvite: api.createInvite,
  revokeInvite: vi.fn(),
  removeMember: vi.fn(),
}));
vi.mock('../services/manageMenu', () => ({
  fetchManagedMenu: api.fetchManagedMenu,
  updateMenuItem: api.updateMenuItem,
  createMenuItem: vi.fn(),
  archiveMenuItem: vi.fn(),
  setAvailability: vi.fn(),
  reorderMenu: vi.fn(),
}));
vi.mock('../services/manageModifiers', () => ({
  fetchModifierGroups: vi.fn().mockResolvedValue({ groups: [], itemGroupIds: {} }),
}));
vi.mock('../services/stock', () => ({
  fetchStock: api.fetchStock,
  changeStock: vi.fn(),
  fetchStockMovements: vi.fn(),
}));
vi.mock('../features/manage/usePhotoUpload', () => ({
  usePhotoUpload: () => ({
    status: 'idle',
    preview: null,
    uploadId: null,
    error: null,
    upload: vi.fn(),
    cancel: vi.fn(),
    retry: vi.fn(),
  }),
}));
const auth = vi.hoisted(() => ({ user: null as User | null }));
vi.mock('../features/auth/authStore', () => ({
  useAuthStore: (select: (s: typeof auth) => unknown) => select(auth),
}));

const { ApiError } = await import('../services/api');
const { ManageProfileTab } = await import('../pages/ManageProfile');
const { OpenBranch } = await import('../features/manage/OpenBranch');
const { ManageHoursPage } = await import('../pages/ManageHours');
const { ManageSettingsTab } = await import('../pages/ManageSettings');
const { ManageTeamTab } = await import('../pages/ManageTeam');
const { ManageMenuTab } = await import('../pages/ManageMenu');
const { ManageStockTab } = await import('../pages/ManageStock');

beforeAll(async () => {
  expect(await loadCatalog('hi')).toBe(true);
});

const refusal = (message: string, field?: string) =>
  new ApiError(400, 'REFUSED', message, field ? { field } : undefined);
const fill = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const NOT_FOUND = 'Store not found.';
const store = {
  id: 's1',
  slug: 'north',
  name: 'North',
  status: 'DRAFT',
  isTemplate: false,
  area: 'Campus',
  address: null,
  contactPhone: null,
  tagline: 'Hot chai',
  description: '',
  tags: [] as string[],
  location: null,
} as ManagedStore;
const manager = {
  role: 'CUSTOMER',
  ownedBrands: [{ id: 'b1', name: 'B', slug: 'b' }],
  memberships: [{ storeId: 's1', storeSlug: 'north', storeName: 'S', role: 'MANAGER' }],
} as unknown as User;
const settings = {
  maxQuantityPerItem: 10,
  lowStockThreshold: 5,
  staffOrderListLimit: 100,
  lastOrderMinutesBeforeClose: 0,
  etaBaseMinutes: 15,
  etaExtraItemMinutes: 1,
  etaParallelOrders: 2,
  etaQueueMinutes: 3,
  etaBufferMinutes: 3,
  etaMaxMinutes: 90,
  prepGroupMinutes: 5,
  pickupWindowMinutes: 30,
  staffCanEditStock: true,
};

beforeEach(() => {
  vi.resetAllMocks();
  auth.user = manager;
  api.fetchMyBrands.mockResolvedValue([]);
  api.fetchStoreSettings.mockResolvedValue(settings);
  api.fetchStock.mockResolvedValue({ items: [], lowStockThreshold: 3 });
});

describe('profile and new branch', () => {
  it('the profile: a field error, then a form error', async () => {
    api.updateStoreProfile.mockRejectedValueOnce(refusal(NOT_FOUND, 'contactPhone'));
    const view = mountSwitchable(<ManageProfileTab store={store} onSaved={() => {}} />);
    fill('Phone', '12');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(NOT_FOUND);
    await followsTheSwitch(
      view,
      () => screen.getByText(/Store not found\.|स्टोर नहीं मिला।/),
      NOT_FOUND,
    );

    api.updateStoreProfile.mockRejectedValueOnce(new Error('offline'));
    fill('Phone', '123');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const form = () => screen.getByRole('alert');
    await screen.findByRole('alert');
    await followsTheSwitch(view, form, 'Something went wrong. Please try again.');
  });

  it('a new branch: a name that is too short, and a refusal', async () => {
    api.openBranch.mockRejectedValue(refusal(NOT_FOUND));
    const view = mountSwitchable(
      <OpenBranch brandId="b1" onOpened={() => {}} onCancel={() => {}} />,
    );
    fill('Branch name', 'N');
    fireEvent.click(screen.getByRole('button', { name: 'Open the branch' }));
    const short = () => screen.getByText(/at least \d+ characters|कम से कम \d+ अक्षर/);
    const n = /(\d+)/.exec(short().textContent ?? '')?.[1] ?? '';
    await followsTheSwitch(view, short, 'Use at least {n} characters.', { n });

    fill('Branch name', 'North Gate');
    fireEvent.click(screen.getByRole('button', { name: 'Open the branch' }));
    await screen.findByRole('alert');
    await followsTheSwitch(view, () => screen.getByRole('alert'), NOT_FOUND);
  });
});

describe('hours, settings and the team', () => {
  it('hours: a refused week, and a refused removal of a special day', async () => {
    const monday = { dayOfWeek: 1, opensAt: '09:00', closesAt: '17:00' };
    const day = '2030-01-01';
    const holiday = {
      id: 'e1',
      startsOn: day,
      endsOn: day,
      kind: 'CLOSED',
      label: 'Holiday',
      opensAt: null,
      closesAt: null,
    };
    api.fetchManagedHours.mockResolvedValue({
      timezone: 'Asia/Kolkata',
      hours: [monday],
      exceptions: [holiday],
    });
    api.saveStoreHours.mockRejectedValue(refusal('Opening times on a day cannot overlap.'));
    api.deleteScheduleException.mockRejectedValue(refusal(NOT_FOUND));
    const view = mountSwitchable(
      <ManageHoursPage
        store={{ id: 's1', brand: { id: 'b1', name: 'B', slug: 'b' } }}
        onChanged={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add time slot, Monday' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save hours' }));
    await screen.findByRole('alert');
    await followsTheSwitch(
      view,
      () => screen.getByRole('alert'),
      'Opening times on a day cannot overlap.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove Holiday' }));
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
    const removal = () => screen.getAllByRole('alert')[1]!;
    await followsTheSwitch(view, removal, NOT_FOUND);
  });

  it('settings: a refused save', async () => {
    api.updateStoreSettings.mockRejectedValue(refusal(NOT_FOUND));
    const view = mountSwitchable(<ManageSettingsTab storeId="s1" />);
    await screen.findByLabelText(/Low-stock/);
    fill(/Low-stock/, '8');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('alert');
    await followsTheSwitch(view, () => screen.getByRole('alert'), NOT_FOUND);
  });

  it('the team: an empty email, and a refused invite', async () => {
    api.fetchTeam.mockResolvedValue({ members: [], invites: [] });
    api.createInvite.mockRejectedValue(refusal(NOT_FOUND));
    const view = mountSwitchable(
      <ManageTeamTab
        store={{ id: 's1', brand: { id: 'b1', name: 'B', slug: 'b' } }}
        user={manager}
      />,
    );
    await screen.findByText('Invite someone above.');
    fireEvent.click(screen.getByRole('button', { name: 'Create invite link' }));
    const empty = () => screen.getByText(/Please enter your email\.|कृपया अपना ईमेल लिखें।/);
    await followsTheSwitch(view, empty, 'Please enter your email.');

    fill('Email', 'new@x.test');
    fireEvent.click(screen.getByRole('button', { name: 'Create invite link' }));
    await waitFor(() => expect(api.createInvite).toHaveBeenCalled());
    const refused = () => screen.getByText(/Store not found\.|स्टोर नहीं मिला।/);
    await screen.findByText(NOT_FOUND);
    await followsTheSwitch(view, refused, NOT_FOUND);
  });
});

describe('menu and stock switch', () => {
  it('the menu: a refused switch', async () => {
    const tea = {
      id: 'a',
      name: 'Tea',
      category: 'Drinks',
      description: '',
      price: 50,
      imageUrl: null,
      diet: null,
      isAvailable: true,
      isEnabled: true,
      isPopular: false,
      sortOrder: 0,
      stockQuantity: null,
      archivedAt: null,
    } as ManagedMenuItem;
    api.fetchManagedMenu.mockResolvedValue([tea]);
    api.updateMenuItem.mockRejectedValue(refusal('Item not found.'));
    const view = mountSwitchable(
      <ManageMenuTab
        store={{ id: 's1', slug: 'cafe', brand: { id: 'b1', name: 'B', slug: 'b' } }}
      />,
    );
    fireEvent.click(await screen.findByRole('switch', { name: 'Tea on the menu' }));
    await screen.findByRole('alert');
    await followsTheSwitch(view, () => screen.getByRole('alert'), 'Item not found.');
  });

  it('the staff-can-change-stock switch: a refused change', async () => {
    api.updateStoreSettings.mockRejectedValue(refusal(NOT_FOUND));
    const view = mountSwitchable(<ManageStockTab store={{ id: 's1', slug: 'cafe' }} />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Staff can change stock' }));
    await screen.findByRole('alert');
    await followsTheSwitch(view, () => screen.getByRole('alert'), NOT_FOUND);
  });
});
