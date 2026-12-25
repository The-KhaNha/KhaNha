import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/api';
import { fetchStoreRuns } from '../../services/preOrders';
import { useOrderRuns } from './useOrderRuns';

vi.mock('../../services/preOrders', () => ({ fetchStoreRuns: vi.fn() }));
const read = vi.mocked(fetchStoreRuns);
const offline = new ApiError(0, 'UNKNOWN', 'offline');

afterEach(() => read.mockReset());

describe('useOrderRuns', () => {
  it('keeps a failed read standing through a retry, until a read succeeds', async () => {
    read.mockResolvedValueOnce([]);
    const { result } = renderHook(() => useOrderRuns('s1', true));
    await waitFor(() => expect(result.current.data).toEqual([]));

    read.mockRejectedValueOnce(offline);
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.error).toBe(offline));

    let answer!: (runs: []) => void;
    read.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    act(() => result.current.reload());
    expect(result.current.error).toBe(offline);

    // A later millisecond than the first read, as `updatedAt` tells the two apart.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await act(async () => answer([]));
    expect(result.current.error).toBeNull();
  });
});
