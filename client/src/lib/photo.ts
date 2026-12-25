/** The worker's WebP variant widths (server/src/schemas/limits.ts MEDIA_VARIANTS.widths; photo.test.ts keeps them equal). */
export const VARIANT_WIDTHS = [400, 900] as const;

const WIDEST_VARIANT = new RegExp(
  `^(/media/stores/[\\w-]+/variants/[0-9a-f]{16})-${VARIANT_WIDTHS.at(-1)}\\.webp$`,
);

/**
 * srcset for a photo known only by its widest variant's URL (a store cover, a cart line, an order item): the worker
 * wrote every width under the same content key, so a phone takes the 400px one (~4× fewer bytes). Any other URL gets
 * none. Menu items carry their own (`MenuItem.imageSrcSet`).
 */
export function photoSrcSet(src: string): string | undefined {
  const base = WIDEST_VARIANT.exec(src)?.[1];
  return base ? VARIANT_WIDTHS.map((w) => `${base}-${w}.webp ${w}w`).join(', ') : undefined;
}

/**
 * A photo that fails to load (a dropped connection, a CDN miss, a file not there yet) is tried again after each wait:
 * first the full file the API named, then that file again with a fresh query. After the last one the placeholder stays; the next
 * visit to the page tries from the start.
 */
export const PHOTO_RETRY_DELAYS_MS = [2 * 1000, 8 * 1000] as const;

export interface PhotoVariant {
  url: string;
  width: number;
}

/**
 * Every file of a photo, narrowest first: its own srcset (`MenuItem.imageSrcSet`, "/a-400.webp 400w, /a-900.webp 900w"),
 * else the widths derived from its widest variant's URL (photoSrcSet). Empty for any other URL.
 */
export function photoVariants(src: string, srcSet?: string | null): PhotoVariant[] {
  const set = srcSet ?? photoSrcSet(src);
  if (!set) return [];
  const variants: PhotoVariant[] = [];
  for (const entry of set.split(',')) {
    const [url, descriptor] = entry.trim().split(/\s+/);
    const width = Number(descriptor?.replace(/w$/, ''));
    if (url && Number.isInteger(width) && width > 0) variants.push({ url, width });
  }
  return variants.sort((a, b) => a.width - b.width);
}

/**
 * The variant worth fetching after the first one for a box `cssWidth` pixels wide on a screen of `dpr`: the narrowest
 * that covers the box's device pixels, else the widest there is. null when the first (narrowest) already covers them.
 */
export function sharperVariant(
  variants: PhotoVariant[],
  cssWidth: number,
  dpr: number,
): PhotoVariant | null {
  const first = variants[0];
  if (!first || cssWidth <= 0) return null;
  const needed = cssWidth * dpr;
  if (first.width >= needed) return null;
  const target = variants.find((v) => v.width >= needed) ?? variants.at(-1);
  return target && target.width > first.width ? target : null;
}

interface NetworkInformation {
  saveData?: boolean;
  effectiveType?: string;
}

/**
 * Whether sharper photos may be fetched at all: not when the person asked the browser to save data, nor on a 2g link,
 * where even one extra photo competes with the order. Chromium says so; a browser that cannot say is allowed.
 */
export function sharperPhotosAllowed(): boolean {
  const connection = (navigator as Navigator & { connection?: NetworkInformation }).connection;
  return !connection?.saveData && !/^(slow-2g|2g)$/.test(connection?.effectiveType ?? '');
}

/**
 * Spread onto the one image that is the page's largest paint (the store cover), so the browser fetches it before the
 * food photos discovered at the same moment. Renders as the `fetchpriority` attribute.
 */
export const LCP_IMAGE_PROPS = {
  fetchPriority: 'high',
  loading: 'eager',
  decoding: 'async',
} as const;
