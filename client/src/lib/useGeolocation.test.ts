import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GEO_MAX_AGE_MS,
  GEO_TIMEOUT_MS,
  geoReducer,
  useGeolocation,
  type GeoEvent,
  type GeoEventType,
  type GeoState,
  type GeoStatus,
} from './useGeolocation';

const position = { lat: 12.5, lng: 77.5 };
const STATUSES: GeoStatus[] = ['idle', 'asking', 'located', 'denied', 'unavailable', 'timed_out'];
const EVENTS: GeoEventType[] = ['ask', 'success', 'denied', 'unavailable', 'timeout'];
const fromAsking: Record<GeoEventType, GeoStatus> = {
  ask: 'asking',
  success: 'located',
  denied: 'denied',
  unavailable: 'unavailable',
  timeout: 'timed_out',
};

describe('geoReducer', () => {
  it.each(STATUSES.flatMap((s) => EVENTS.map((e) => [s, e] as const)))(
    '%s + %s',
    (status, type) => {
      const state: GeoState = status === 'located' ? { status, position } : { status };
      const event: GeoEvent = type === 'success' ? { type, position } : { type };
      const expected = status === 'asking' ? fromAsking[type] : type === 'ask' ? 'asking' : status;
      expect(geoReducer(state, event).status).toBe(expected);
    },
  );
});

describe('useGeolocation', () => {
  afterEach(() => vi.unstubAllGlobals());

  type Answer = Parameters<Geolocation['getCurrentPosition']>;
  function stub() {
    const get = vi.fn<(...args: Answer) => void>();
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: get } });
    return get;
  }
  const failure = (code: number) =>
    ({ code, PERMISSION_DENIED: 1, TIMEOUT: 3 }) as GeolocationPositionError;

  it('asks nothing on mount, then once with the timeout, and reports the position', () => {
    const get = stub();
    const located = vi.fn();
    const { result } = renderHook(() => useGeolocation());
    expect(get).not.toHaveBeenCalled();
    act(() => {
      result.current.ask(located);
      result.current.ask(located);
    });
    expect(get).toHaveBeenCalledOnce();
    expect(get.mock.calls[0]![2]).toMatchObject({
      timeout: GEO_TIMEOUT_MS,
      maximumAge: GEO_MAX_AGE_MS,
    });
    act(() =>
      get.mock.calls[0]![0]({
        coords: { latitude: 12.5, longitude: 77.5 },
      } as GeolocationPosition),
    );
    expect(result.current.state).toEqual({ status: 'located', position });
    expect(located).toHaveBeenCalledWith(position);
  });

  it.each([
    [1, 'denied'],
    [2, 'unavailable'],
    [3, 'timed_out'],
  ])('error code %i is %s, and asking again is possible', (code, status) => {
    const get = stub();
    const { result } = renderHook(() => useGeolocation());
    act(() => result.current.ask());
    act(() => get.mock.calls[0]![1]!(failure(code)));
    expect(result.current.state.status).toBe(status);
    act(() => result.current.ask());
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('is unavailable where the browser has no geolocation', () => {
    vi.stubGlobal('navigator', {});
    const { result } = renderHook(() => useGeolocation());
    act(() => result.current.ask());
    expect(result.current.state.status).toBe('unavailable');
  });
});
