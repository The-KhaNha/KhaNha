import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CACHE_PREFIX } from '../../lib/useResource';
import type { Announcement } from '../../types/api';

const svc = vi.hoisted(() => ({
  fetchAnnouncements: vi.fn(),
  createAnnouncement: vi.fn(),
  updateAnnouncement: vi.fn(),
  deleteAnnouncement: vi.fn(),
}));
vi.mock('../../services/announcements', () => svc);
const { PlatformNotices } = await import('./PlatformNotices');

const notice: Announcement = {
  id: 'n1',
  kind: 'ANNOUNCEMENT',
  title: 'Exams week: cafés close at 6',
  body: null,
  imageUrl: null,
  menuItemId: null,
  position: 0,
  startsAt: '2026-12-19T04:30:00.000Z',
  endsAt: null,
  createdAt: '2026-12-19T04:30:00.000Z',
};

describe('PlatformNotices', () => {
  beforeEach(() => {
    localStorage.clear();
    svc.fetchAnnouncements.mockReset().mockResolvedValue([notice]);
    svc.createAnnouncement.mockReset().mockResolvedValue(notice);
    svc.updateAnnouncement.mockReset().mockResolvedValue(notice);
    svc.deleteAnnouncement.mockReset().mockResolvedValue(undefined);
  });

  it('lists the platform notices, read with no store', async () => {
    render(<PlatformNotices />);
    expect(await screen.findByText('Exams week: cafés close at 6')).toBeInTheDocument();
    expect(svc.fetchAnnouncements).toHaveBeenCalledWith(null);
  });

  it('posts a notice with no photo and no item, and drops the saved store list', async () => {
    localStorage.setItem(`${CACHE_PREFIX}stores`, '{}');
    render(<PlatformNotices />);
    fireEvent.click(await screen.findByRole('button', { name: 'New notice' }));
    expect(screen.queryByText('Opens the item')).not.toBeInTheDocument();
    expect(screen.queryByText('Photo')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Holiday on Monday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(svc.createAnnouncement).toHaveBeenCalled());
    const [storeId, input] = svc.createAnnouncement.mock.calls[0]!;
    expect(storeId).toBeNull();
    expect(input).toMatchObject({ title: 'Holiday on Monday' });
    expect(input).not.toHaveProperty('menuItemId');
    expect(input).not.toHaveProperty('imageUploadId');
    await waitFor(() => expect(localStorage.getItem(`${CACHE_PREFIX}stores`)).toBeNull());
    expect(await screen.findByRole('button', { name: 'New notice' })).toBeInTheDocument();
  });

  it('takes a notice down', async () => {
    render(<PlatformNotices />);
    fireEvent.click(await screen.findByText('Exams week: cafés close at 6'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(svc.deleteAnnouncement).toHaveBeenCalledWith(null, 'n1'));
  });

  it('never re-creates a notice deleted while the list was refreshing', async () => {
    let finishReload: (rows: Announcement[]) => void = () => {};
    svc.fetchAnnouncements
      .mockResolvedValueOnce([notice])
      .mockReturnValueOnce(new Promise<Announcement[]>((resolve) => (finishReload = resolve)));
    render(<PlatformNotices />);
    fireEvent.click(await screen.findByText('Exams week: cafés close at 6'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    // The stale row is still listed while the reload runs: reopen it, then the reload drops it.
    fireEvent.click(await screen.findByText('Exams week: cafés close at 6'));
    await act(async () => finishReload([]));
    // Still an edit of that notice: its labels, and its update (which the server answers 404).
    expect(screen.getByRole('heading', { name: 'Change slide' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(svc.updateAnnouncement).toHaveBeenCalled());
    expect(svc.updateAnnouncement.mock.calls[0]![1]).toBe('n1');
    expect(svc.createAnnouncement).not.toHaveBeenCalled();
  });
});
