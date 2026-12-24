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

  it('marks each notice Live or Scheduled, live ones first', async () => {
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    svc.fetchAnnouncements.mockResolvedValue([
      { ...notice, id: 'n3', title: 'Later', startsAt: at(7_200_000) },
      { ...notice, id: 'n2', title: 'Soon', startsAt: at(3_600_000) },
      notice,
    ]);
    render(<PlatformNotices />);
    await screen.findByText('Later');
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^Exams week.*Live/),
      expect.stringMatching(/^Soon.*Scheduled/),
      expect.stringMatching(/^Later.*Scheduled/),
    ]);
  });

  it('reads a notice posted just now as Live, not Scheduled', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime('2026-12-20T10:00:00Z');
      svc.fetchAnnouncements.mockResolvedValueOnce([]);
      render(<PlatformNotices />);
      fireEvent.click(await screen.findByRole('button', { name: 'New notice' }));
      // Time passes while the form is filled in; the server stamps the start when it posts.
      vi.setSystemTime('2026-12-20T10:00:30Z');
      svc.fetchAnnouncements.mockResolvedValue([
        { ...notice, startsAt: '2026-12-20T10:00:30.000Z' },
      ]);
      fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Now' } });
      fireEvent.click(screen.getByRole('button', { name: 'Post' }));
      expect(await screen.findByText('Live')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a notice that ends while the page is open', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      vi.setSystemTime('2026-12-20T10:00:00Z');
      svc.fetchAnnouncements.mockResolvedValue([{ ...notice, endsAt: '2026-12-20T10:00:30.000Z' }]);
      render(<PlatformNotices />);
      await act(async () => {});
      expect(screen.getByText('Live')).toBeInTheDocument();
      act(() => void vi.advanceTimersByTime(60_000));
      expect(screen.queryByText(notice.title)).not.toBeInTheDocument();
      expect(screen.getByText('No notices')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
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
