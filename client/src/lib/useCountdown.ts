import { useEffect, useState } from 'react';
import { secondsLeft } from '../features/orders/pickupRules';

/**
 * Whole seconds until `deadline` (ISO), or null with none. One interval per mounted view: it skips ticks while the
 * tab is hidden (catching up when it shows again) and stops for good at 0.
 */
export function useCountdown(deadline: string | null | undefined): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline == null) return;
    const end = Date.parse(deadline);
    const tick = () => {
      if (document.hidden) return;
      const at = Date.now();
      setNow(at);
      if (at >= end) window.clearInterval(id);
    };
    const id = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    tick();
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [deadline]);
  return deadline == null ? null : secondsLeft(deadline, now);
}
