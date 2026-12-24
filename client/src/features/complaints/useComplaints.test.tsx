import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_FALLBACK } from '../config/fallbacks';
import { handled } from './fixtures';

const api = vi.hoisted(() => ({
  fetchMyComplaints: vi.fn(),
  fetchStoreComplaints: vi.fn(),
  fetchEscalated: vi.fn(),
  fetchComplaintPhoto: vi.fn(),
}));
vi.mock('../../services/complaints', () => api);
vi.mock('../config/useConfig', () => ({
  useConfig: () => ({ ...CONFIG_FALLBACK, polling: { ...CONFIG_FALLBACK.polling, orderMs: 20 } }),
}));

const { useMyComplaints, useStoreComplaints, useEscalatedComplaints, useComplaintPhoto } =
  await import('./useComplaints');

beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.unstubAllGlobals());

describe('complaint lists', () => {
  it.each<[string, ReturnType<typeof vi.fn>, () => { data: { photo: string | null }[] | null }]>([
    ['mine', api.fetchMyComplaints, () => useMyComplaints()],
    ['store', api.fetchStoreComplaints, () => useStoreComplaints('s1', 'open')],
    ['escalated', api.fetchEscalated, () => useEscalatedComplaints('open')],
  ])(
    '%s: reads again while a photo is PROCESSING, and stops once it is READY',
    async (_n, fetch, hook) => {
      fetch
        .mockResolvedValueOnce([handled({ photo: 'PROCESSING' })])
        .mockResolvedValue([handled({ photo: 'READY' })]);
      const { result } = renderHook(hook);
      await waitFor(() => expect(result.current.data?.[0]?.photo).toBe('READY'));
      const calls = fetch.mock.calls.length;
      expect(calls).toBeGreaterThanOrEqual(2);
      await new Promise((r) => setTimeout(r, 80));
      expect(fetch.mock.calls.length).toBe(calls);
    },
  );

  it('does not poll a list with no photo being checked', async () => {
    api.fetchMyComplaints.mockResolvedValue([handled({ photo: 'READY' })]);
    renderHook(() => useMyComplaints());
    await waitFor(() => expect(api.fetchMyComplaints).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 80));
    expect(api.fetchMyComplaints).toHaveBeenCalledTimes(1);
  });
});

describe('useEscalatedComplaints', () => {
  it('drops the Answered list it held once the read was switched off, rather than showing it again', async () => {
    api.fetchEscalated.mockResolvedValueOnce([handled({})]).mockReturnValue(new Promise(() => {}));
    const { result, rerender } = renderHook(
      ({ view, on }: { view: 'open' | 'resolved'; on: boolean }) =>
        useEscalatedComplaints(view, on),
      { initialProps: { view: 'resolved', on: true } },
    );
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    rerender({ view: 'open', on: false });
    rerender({ view: 'resolved', on: true });
    expect(result.current.data).toBeNull();
    expect(result.current.isLoading).toBe(true);
  });
});

describe('useComplaintPhoto', () => {
  it('makes the object URL from the accepted blob, never in the fetcher, and revokes it on unmount', async () => {
    const created = vi.fn(() => 'blob:one');
    const revoked = vi.fn();
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked }),
    );
    let resolve: (b: Blob) => void = () => {};
    api.fetchComplaintPhoto.mockReturnValue(new Promise<Blob>((r) => (resolve = r)));
    const { result, unmount } = renderHook(() => useComplaintPhoto('c1', true));
    expect(created).not.toHaveBeenCalled();
    resolve(new Blob(['x']));
    await waitFor(() => expect(result.current.url).toBe('blob:one'));
    expect(created).toHaveBeenCalledTimes(1);
    unmount();
    expect(revoked).toHaveBeenCalledWith('blob:one');
  });

  it('a read discarded by an unmount creates no URL', async () => {
    const created = vi.fn(() => 'blob:late');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() }),
    );
    let resolve: (b: Blob) => void = () => {};
    api.fetchComplaintPhoto.mockReturnValue(new Promise<Blob>((r) => (resolve = r)));
    const { unmount } = renderHook(() => useComplaintPhoto('c1', true));
    unmount();
    resolve(new Blob(['x']));
    await new Promise((r) => setTimeout(r, 20));
    expect(created).not.toHaveBeenCalled();
  });
});
