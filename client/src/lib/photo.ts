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
 * Spread onto the one image that is the page's largest paint (the store cover), so the browser fetches it before the
 * food photos discovered at the same moment. Renders as the `fetchpriority` attribute.
 */
export const LCP_IMAGE_PROPS = {
  fetchPriority: 'high',
  loading: 'eager',
  decoding: 'async',
} as const;
