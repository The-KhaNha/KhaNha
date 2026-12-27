import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ userId: 'u1' as string | null, on: true }));
const fetchUsuals = vi.hoisted(() => vi.fn());
vi.mock('../../services/usuals', () => ({ fetchUsuals }));
vi.mock('../auth/authStore', () => ({
  useAuthStore: (select: (s: unknown) => unknown) =>
    select({ user: state.userId ? { id: state.userId } : null }),
}));
vi.mock('../config/useConfig', () => ({
  useConfig: () => ({ features: { usuals: state.on } }),
}));
const { useUsuals } = await import('./useUsuals');

const items = [{ menuItemId: 'm1', orderCount: 3 }];

describe('useUsuals', () => {
  beforeEach(() => {
    state.userId = 'u1';
    state.on = true;
    fetchUsuals.mockReset().mockResolvedValue({ userId: 'u1', items });
  });

  it('loads the signed-in customer\u2019s usuals', async () => {
    const { result } = renderHook(() => useUsuals('s1'));
    await waitFor(() => expect(result.current.usuals).toEqual(items));
    expect(fetchUsuals).toHaveBeenCalledWith('s1');
  });

  it.each([
    ['signed out', () => (state.userId = null)],
    ['the flag is off', () => (state.on = false)],
  ])('asks for nothing while %s', (_label, set) => {
    set();
    const { result } = renderHook(() => useUsuals('s1'));
    expect(result.current).toEqual({ usuals: [], isLoading: false, active: false });
    expect(fetchUsuals).not.toHaveBeenCalled();
  });

  it('shows nothing once signed out', async () => {
    const { result, rerender } = renderHook(() => useUsuals('s1'));
    await waitFor(() => expect(result.current.usuals).toEqual(items));
    state.userId = null;
    rerender();
    expect(result.current.usuals).toEqual([]);
  });

  it('drops the answer the moment another account is signed in, before any new request', async () => {
    const { result, rerender } = renderHook(() => useUsuals('s1'));
    await waitFor(() => expect(result.current.usuals).toEqual(items));
    fetchUsuals.mockReturnValue(new Promise(() => {}));
    state.userId = 'u2';
    rerender();
    expect(result.current.usuals).toEqual([]);
  });

  it('never shows an answer computed for another account', async () => {
    fetchUsuals.mockResolvedValue({ userId: 'u2', items });
    const { result } = renderHook(() => useUsuals('s1'));
    await waitFor(() => expect(fetchUsuals).toHaveBeenCalled());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.usuals).toEqual([]);
  });
});
