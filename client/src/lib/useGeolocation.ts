import { useCallback, useReducer, useRef } from 'react';

// The device's position, asked only when the person taps for it. It lives in memory: never stored, never logged.

/** Presentation constants: how long one ask may take, and how old a position the browser may answer with. */
export const GEO_TIMEOUT_MS = 10_000;
export const GEO_MAX_AGE_MS = 60_000;

export type GeoStatus = 'idle' | 'asking' | 'located' | 'denied' | 'unavailable' | 'timed_out';
export type GeoEventType = 'ask' | 'success' | 'denied' | 'unavailable' | 'timeout';

export interface Position {
  lat: number;
  lng: number;
}

/** Every move there is; a pair not named here changes nothing. */
export const GEO_TRANSITIONS: Record<GeoStatus, Partial<Record<GeoEventType, GeoStatus>>> = {
  idle: { ask: 'asking' },
  asking: {
    success: 'located',
    denied: 'denied',
    unavailable: 'unavailable',
    timeout: 'timed_out',
  },
  located: { ask: 'asking' },
  denied: { ask: 'asking' },
  unavailable: { ask: 'asking' },
  timed_out: { ask: 'asking' },
};

export type GeoState =
  { status: Exclude<GeoStatus, 'located'> } | { status: 'located'; position: Position };

export type GeoEvent =
  { type: Exclude<GeoEventType, 'success'> } | { type: 'success'; position: Position };

export function geoReducer(state: GeoState, event: GeoEvent): GeoState {
  const status = GEO_TRANSITIONS[state.status][event.type];
  if (!status) return state;
  if (status !== 'located') return { status };
  // Only `success` leads here (the table above).
  return event.type === 'success' ? { status, position: event.position } : state;
}

export function useGeolocation() {
  const [state, dispatch] = useReducer(geoReducer, { status: 'idle' });
  // One request at a time: a second tap before the render would otherwise ask twice.
  const busy = useRef(false);

  /** `onLocated` is for a caller that copies the position into its own state. */
  const ask = useCallback((onLocated?: (position: Position) => void) => {
    if (busy.current) return;
    busy.current = true;
    dispatch({ type: 'ask' });
    // Absent on an old browser and outside a secure context.
    if (!navigator.geolocation) {
      busy.current = false;
      dispatch({ type: 'unavailable' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        busy.current = false;
        const position = { lat: coords.latitude, lng: coords.longitude };
        dispatch({ type: 'success', position });
        onLocated?.(position);
      },
      (error) => {
        busy.current = false;
        dispatch({
          type:
            error.code === error.PERMISSION_DENIED
              ? 'denied'
              : error.code === error.TIMEOUT
                ? 'timeout'
                : 'unavailable',
        });
      },
      { enableHighAccuracy: true, timeout: GEO_TIMEOUT_MS, maximumAge: GEO_MAX_AGE_MS },
    );
  }, []);

  return { state, ask };
}
