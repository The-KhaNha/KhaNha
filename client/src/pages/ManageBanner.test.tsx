import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Announcement, ManagedMenuItem, StoreSettings } from '../types/api';
import { CACHE_PREFIX } from '../lib/useResource';

const api = vi.hoisted(() => ({
  fetchAnnouncements: vi.fn(),
  createAnnouncement: vi.fn(),
  updateAnnouncement: vi.fn(),
  deleteAnnouncement: vi.fn(),
  fetchManagedMenu: vi.fn(),
  fetchStoreSettings: vi.fn(),
  updateStoreSettings: vi.fn(),
}));
vi.mock('../services/announcements', () => api);
vi.mock('../services/manageMenu', () => ({ fetchManagedMenu: api.fetchManagedMenu }));
vi.mock('../services/manage', () => ({
  fetchStoreSettings: api.fetchStoreSettings,
  updateStoreSettings: api.updateStoreSettings,
}));

const { ManageBannerTab } = await import('./ManageBanner');

const store = { id: 's1', slug: 'cafe' };
const slide = (id: string, title: string, position: number): Announcement => ({
  id,
  kind: 'SPECIAL',
  title,
  body: null,
  imageUrl: null,
  menuItemId: null,
  position,
  startsAt: '2026-12-19T04:30:00.000Z',
  endsAt: null,
  createdAt: '2026-12-19T04:30:00.000Z',
});
const settings = { bannerAutoOff: [] } as unknown as StoreSettings;

describe('ManageBannerTab', () => {
  beforeEach(() => {
    localStorage.clear();
    Element.prototype.scrollTo = vi.fn();
    api.fetchAnnouncements
      .mockReset()
      .mockResolvedValue([slide('a', 'Paneer roll', 0), slide('b', 'Diwali thali', 1)]);
    api.fetchManagedMenu.mockReset().mockResolvedValue([] as ManagedMenuItem[]);
    api.fetchStoreSettings.mockReset().mockResolvedValue(settings);
    api.updateStoreSettings
      .mockReset()
      .mockResolvedValue({ ...settings, bannerAutoOff: ['TRENDING'] });
    api.updateAnnouncement.mockReset().mockResolvedValue(slide('a', 'Paneer roll', 1));
  });

  it('lists the slides and previews them as the banner draws them', async () => {
    render(<ManageBannerTab store={store} />);
    expect(await screen.findByRole('button', { name: 'Open Paneer roll' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: "What's on" })).toBeInTheDocument();
  });

  it('moves a slide down by saving both positions, and drops the saved public menu', async () => {
    localStorage.setItem(`${CACHE_PREFIX}menu:cafe`, '{}');
    render(<ManageBannerTab store={store} />);
    expect(await screen.findByRole('button', { name: 'Move Paneer roll up' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move Paneer roll down' }));
    await waitFor(() => expect(api.updateAnnouncement).toHaveBeenCalledTimes(2));
    expect(api.updateAnnouncement).toHaveBeenCalledWith('s1', 'b', { position: 0 });
    expect(api.updateAnnouncement).toHaveBeenCalledWith('s1', 'a', { position: 1 });
    await waitFor(() => expect(localStorage.getItem(`${CACHE_PREFIX}menu:cafe`)).toBeNull());
  });

  it('shows the saved order at once, before the reload returns, so a second move starts from it', async () => {
    api.updateAnnouncement.mockReset().mockResolvedValue(slide('a', 'Paneer roll', 1));
    render(<ManageBannerTab store={store} />);
    const first = await screen.findByRole('button', { name: 'Move Paneer roll down' });
    api.fetchAnnouncements.mockReturnValue(new Promise(() => undefined));
    fireEvent.click(first);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Move Paneer roll up' })).toBeEnabled(),
    );
    expect(screen.getByRole('button', { name: 'Move Paneer roll down' })).toBeDisabled();
  });

  it('waits for every reorder save to settle before it reloads', async () => {
    let failB: (e: Error) => void = () => undefined;
    api.updateAnnouncement
      .mockReset()
      .mockImplementation((_s, id: string) =>
        id === 'b' ? new Promise((_, rej) => (failB = rej)) : Promise.resolve(slide(id, id, 1)),
      );
    render(<ManageBannerTab store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Move Paneer roll down' }));
    await waitFor(() => expect(api.updateAnnouncement).toHaveBeenCalledTimes(2));
    expect(api.fetchAnnouncements).toHaveBeenCalledTimes(1);
    failB(new Error('nope'));
    await waitFor(() => expect(api.fetchAnnouncements).toHaveBeenCalledTimes(2));
  });

  it('switches an automatic slide off', async () => {
    render(<ManageBannerTab store={store} />);
    const trending = await screen.findByRole('switch', { name: 'Trending' });
    await waitFor(() => expect(trending).toBeEnabled());
    fireEvent.click(trending);
    await waitFor(() =>
      expect(api.updateStoreSettings).toHaveBeenCalledWith('s1', { bannerAutoOff: ['TRENDING'] }),
    );
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Trending' })).not.toBeChecked());
  });
});
