import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useRunClosed } from './useRunClosed';

const cutoff = '2026-01-01T10:00:00.000Z';
const run = {
  runId: 'r1',
  name: 'Lunch',
  cutoffAt: cutoff,
  pickupFrom: cutoff,
  pickupUntil: cutoff,
  allowNotes: true,
};

describe('useRunClosed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('redraws when the cutoff passes between the render and its effect', () => {
    vi.useFakeTimers();
    vi.spyOn(Date, 'now')
      .mockReturnValue(Date.parse(cutoff) + 1)
      .mockReturnValueOnce(Date.parse(cutoff) - 1);
    const { result } = renderHook(() => useRunClosed(run));
    act(() => {
      vi.runOnlyPendingTimers();
    });
    expect(result.current.closed).toBe(true);
  });
});
