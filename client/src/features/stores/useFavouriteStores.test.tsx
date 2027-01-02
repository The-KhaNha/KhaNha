import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/api';

const state = vi.hoisted(() => ({ userId: 'u1' as string | null, on: true }));
const api = vi.hoisted(() => ({
  fetchFavouriteStores: vi.fn(),
  addFavouriteStore: vi.fn(),
  removeFavouriteStore: vi.fn(),
}));
vi.mock('../../services/favourites', () => api);
vi.mock('../auth/authStore', () => ({
  useAuthStore: (select: (s: unknown) => unknown) =>
    select({ user: state.userId ? { id: state.userId } : null }),
}));
vi.mock('../config/useConfig', () => ({
  useConfig: () => ({ features: { discovery: state.on } }),
}));
const { useFavouriteStores } = await import('./useFavouriteStores');

const load = async () => {
  const hook = renderHook(() => useFavouriteStores());
  await waitFor(() => expect(hook.result.current.loaded).toBe(true));
  return hook;
};

describe('useFavouriteStores', () => {
  beforeEach(() => {
    state.userId = 'u1';
    state.on = true;
    localStorage.clear();
    sessionStorage.clear();
    api.fetchFavouriteStores
      .mockReset()
      .mockResolvedValue({ storeIds: ['a', 'b', 'c'], suggestedStoreIds: ['d'] });
    api.addFavouriteStore.mockReset().mockResolvedValue(undefined);
    api.removeFavouriteStore.mockReset().mockResolvedValue(undefined);
  });

  it.each([
    ['signed out', () => (state.userId = null)],
    ['the flag is off', () => (state.on = false)],
  ])('asks for nothing while %s', (_label, set) => {
    set();
    const { result } = renderHook(() => useFavouriteStores());
    expect(result.current).toMatchObject({ storeIds: [], loaded: false, isLoading: false });
    expect(api.fetchFavouriteStores).not.toHaveBeenCalled();
  });

  it('changes at once, before the server answers, and stores nothing on the device', async () => {
    const { result } = await load();
    api.addFavouriteStore.mockReturnValue(new Promise(() => {}));
    act(() => void result.current.toggle('d'));
    expect(result.current.storeIds).toEqual(['d', 'a', 'b', 'c']);
    expect(api.addFavouriteStore).toHaveBeenCalledWith('d');
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
  });

  it('puts the old value back, in its place, and says why when refused', async () => {
    const { result } = await load();
    api.removeFavouriteStore.mockRejectedValue(new ApiError(500, 'INTERNAL', 'Try later.'));
    await act(async () => expect(await result.current.toggle('b')).toBe('Try later.'));
    expect(result.current.storeIds).toEqual(['a', 'b', 'c']);
    expect(result.current.errorOf('b')).toBe('Try later.');
    expect(result.current.errorOf('a')).toBe('');
  });

  it('ignores a second tap while the store’s call is in flight, not another store’s', async () => {
    const { result } = await load();
    api.addFavouriteStore.mockReturnValue(new Promise(() => {}));
    act(() => void result.current.toggle('d'));
    act(() => void result.current.toggle('d'));
    act(() => void result.current.toggle('e'));
    expect(api.addFavouriteStore.mock.calls).toEqual([['d'], ['e']]);
    expect(api.removeFavouriteStore).not.toHaveBeenCalled();
    expect(result.current.storeIds).toContain('d');
  });

  it('starts a new account empty, before its answer', async () => {
    const { result, rerender } = await load();
    api.fetchFavouriteStores.mockReturnValue(new Promise(() => {}));
    state.userId = 'u2';
    rerender();
    expect(result.current).toMatchObject({ storeIds: [], suggestedStoreIds: [], loaded: false });
  });

  it('asks again on a tap after a failed load', async () => {
    api.fetchFavouriteStores.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Try later.'));
    const { result } = renderHook(() => useFavouriteStores());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => void (await result.current.toggle('d')));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(api.addFavouriteStore).not.toHaveBeenCalled();
  });
});
