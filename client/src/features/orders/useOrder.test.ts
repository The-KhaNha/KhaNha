import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { OrderStatus } from '../../types/api';

const seen = vi.hoisted(() => ({
  pollInterval: null as null | ((o: { status: OrderStatus }) => number | null),
}));
vi.mock('../../lib/useResource', () => ({
  useResource: (_f: unknown, opts: { pollInterval: typeof seen.pollInterval }) => {
    seen.pollInterval = opts.pollInterval;
    return { data: null, isLoading: true, error: null, reload: vi.fn(), mutate: vi.fn() };
  },
}));
vi.mock('../config/useConfig', () => ({ useConfig: () => ({ polling: { orderMs: 5000 } }) }));

import { useOrder } from './useOrder';

describe('useOrder polling', () => {
  it('keeps polling a live order and an EXPIRED one (it may be collected late), and stops on the rest', () => {
    renderHook(() => useOrder('o1'));
    const poll = (status: OrderStatus) => seen.pollInterval?.({ status });
    expect(poll('READY')).toBe(5000);
    expect(poll('EXPIRED')).toBe(5000);
    expect(poll('COLLECTED')).toBeNull();
    expect(poll('CANCELLED')).toBeNull();
  });
});
