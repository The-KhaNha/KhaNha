import { LocateFixed } from 'lucide-react';
import { Button } from '../../components/Button';
import type { useGeolocation } from '../../lib/useGeolocation';
import { usePositionStore } from './positionStore';

/**
 * The home page's "Use my location" row (P12.2). Asked only on a tap. Once located, the page shows Near you and this
 * row says nothing unless no café is in reach. A denial is remembered by the browser, so the row explains how to allow
 * it and never asks again by itself.
 */
export function NearYouRow({
  geo: { state, ask },
  radiusKm,
  empty,
  onLocated,
}: {
  geo: ReturnType<typeof useGeolocation>;
  radiusKm: number;
  empty: boolean;
  onLocated?: () => void;
}) {
  const position = usePositionStore((s) => s.position);
  const setPosition = usePositionStore((s) => s.setPosition);
  if (position && !empty) return null;

  const message = position
    ? `No restaurants with a location within ${radiusKm} km of you.`
    : state.status === 'denied'
      ? 'Location is blocked for this site. To see what’s near you, allow location for this site in your browser’s settings, then try again.'
      : state.status === 'unavailable' || state.status === 'timed_out'
        ? 'We couldn’t find where you are.'
        : 'See what’s near you.';
  const retry = state.status !== 'idle' && state.status !== 'asking';
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-tile border border-line/70 p-3">
      <p role="status" className="min-w-0 flex-1 basis-48 text-sm text-muted">
        {message}
      </p>
      {!position && (
        <Button
          variant="secondary"
          wrap
          loading={state.status === 'asking'}
          iconLeft={<LocateFixed className="h-4 w-4" aria-hidden />}
          onClick={() =>
            ask((found) => {
              setPosition(found);
              onLocated?.();
            })
          }
        >
          {retry ? 'Try again' : 'Use my location'}
        </Button>
      )}
    </div>
  );
}
