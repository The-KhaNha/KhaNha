import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { photoVariants, sharperPhotosAllowed, sharperVariant } from './photo';

/**
 * Sharper photos are fetched one at a time, at low priority, once the page has loaded and the browser is idle: on a slow
 * link they never compete with the page, the order, or each other.
 */
const queue: (() => Promise<void>)[] = [];
let busy = false;

// No requestIdleCallback in Safari: a short wait stands in for it.
const whenIdle = (run: () => void) =>
  typeof window.requestIdleCallback === 'function'
    ? window.requestIdleCallback(run)
    : window.setTimeout(run, 200);

function pump(): void {
  if (busy) return;
  const next = queue.shift();
  if (!next) return;
  busy = true;
  void next().finally(() => {
    busy = false;
    whenIdle(pump);
  });
}

function enqueue(task: () => Promise<void>): void {
  queue.push(task);
  const start = () => whenIdle(pump);
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}

/** How long one sharper photo may take: a stalled download must not hold up every one after it. */
export const SHARPER_PHOTO_TIMEOUT_MS = 30 * 1000;

/**
 * Fetches and decodes `url` off screen; resolves either way (false on failure, timeout or `signal`), so the queue goes
 * on.
 */
function prefetchImage(url: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const image = new Image();
    const settle = (ok: boolean) => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', giveUp);
      resolve(ok);
    };
    const giveUp = () => {
      image.src = ''; // stops the download
      settle(false);
    };
    const timer = window.setTimeout(giveUp, SHARPER_PHOTO_TIMEOUT_MS);
    signal.addEventListener('abort', giveUp, { once: true });
    image.fetchPriority = 'low';
    image.decoding = 'async';
    image.onload = () => {
      // Decoded before the swap, so the visible image changes without a blank frame.
      image.decode().then(
        () => settle(true),
        () => settle(true),
      );
    };
    image.onerror = () => settle(false);
    image.src = url;
  });
}

/**
 * A photo that first shows its 400px file, the fastest on a slow link, and swaps in a sharper one in the background when
 * its box on this screen needs more pixels (the user, 22 December 2026). The sharper file is fetched only once the first
 * one is on screen, the photo is in view, and the person has not asked to save data; files are content-hashed and kept
 * a year, so a photo already fetched comes back from the cache. Pass `attach` as the <img>'s ref and render `src`.
 */
export function useSharperPhoto(
  src: string | null,
  srcSet?: string | null,
): { attach: (img: HTMLImageElement | null) => void; src: string | null } {
  const variants = useMemo(() => (src ? photoVariants(src, srcSet) : []), [src, srcSet]);
  const first = variants[0]?.url ?? src;
  const [sharper, setSharper] = useState<{ for: string; url: string } | null>(null);
  const stop = useRef<() => void>(() => undefined);

  useEffect(() => () => stop.current(), []);

  const attach = useCallback(
    (img: HTMLImageElement | null) => {
      stop.current();
      if (!img || !first || variants.length < 2 || !sharperPhotosAllowed()) return;
      const detached = new AbortController();
      let observer: IntersectionObserver | undefined;
      const upgrade = () => {
        const target = sharperVariant(
          variants,
          img.getBoundingClientRect().width,
          window.devicePixelRatio || 1,
        );
        if (!target) return;
        enqueue(async () => {
          if (detached.signal.aborted) return;
          if (await prefetchImage(target.url, detached.signal)) {
            if (!detached.signal.aborted) setSharper({ for: first, url: target.url });
          }
        });
      };
      const whenVisible = () => {
        if (typeof IntersectionObserver === 'undefined') return upgrade();
        observer = new IntersectionObserver(
          (entries) => {
            if (!entries.some((e) => e.isIntersecting)) return;
            observer?.disconnect();
            upgrade();
          },
          { rootMargin: '100px' },
        );
        observer.observe(img);
      };
      const loaded = () => {
        if (!detached.signal.aborted) whenVisible();
      };
      if (img.complete && img.naturalWidth > 0) loaded();
      else img.addEventListener('load', loaded, { once: true });
      stop.current = () => {
        detached.abort();
        observer?.disconnect();
        img.removeEventListener('load', loaded);
      };
    },
    [first, variants],
  );

  return { attach, src: sharper && sharper.for === first ? sharper.url : (first ?? null) };
}
