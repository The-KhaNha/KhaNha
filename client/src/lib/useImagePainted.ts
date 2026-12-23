import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Whether an <img> is on screen (loaded, or failed, and then painted), or `maxWaitMs` has passed since it was attached,
 * whichever is first: attach `ref` to the image. "Painted" is two animation frames after the load event, so whatever
 * waits on this starts after the image has actually been drawn. An image already in the HTTP cache counts at once.
 * `maxWaitMs` bounds the wait so a stalled image never holds back what waits on it. It runs from the image, not from
 * the page: a menu on a slow link arrives seconds after its page mounts, and a wait counted from the mount had run out
 * before the cover even started, so every food photo then shared the link with it (the 22 December 2026 Slow 4G audit).
 */
export function useImagePainted(maxWaitMs: number): {
  ref: (img: HTMLImageElement | null) => void;
  painted: boolean;
} {
  const [painted, setPainted] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const ref = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img) return;
      if (img.complete) {
        setPainted(true);
        return;
      }
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setPainted(true), maxWaitMs);
      const done = () => requestAnimationFrame(() => requestAnimationFrame(() => setPainted(true)));
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
    },
    [maxWaitMs],
  );

  return { ref, painted };
}
