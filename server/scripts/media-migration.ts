// The bundled photos' move to the media store (P3.3 PR 12a, covers in 12b), shared by `pnpm run migrate:media` and the
// seed: each (store, /images/<name>.jpg) a menu item, an order line or a store cover still shows goes through the
// worker's own variant code, and bundled_photo_refs / move_bundled_photo repoint that store's rows at the media copy.
// Safe to repeat: the variant keys are content-addressed and a moved row is no longer found. The client no longer
// serves /images/ (12b), so the source files live here, in scripts/seed-photos.
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Logger } from 'pino';
import { mediaStore } from '../src/integrations/media';
import { makeVariants } from '../src/jobs/media';
import { env } from '../src/utils/env';
import { supabaseAdmin } from '../src/utils/supabase';
import { BRANDS } from './seed-data';

/** Where the seed's photos are, from server/ (the scripts run there). */
const BUNDLED_DIR = resolve(process.cwd(), 'scripts/seed-photos');
const BUNDLED = /^\/images\/([\w-]+\.jpg)$/;
/** The photos seed-data.ts names: one of these that cannot be read is a broken install, not a stray row. */
const SEED_OWNED = new Set(
  BRANDS.flatMap((b) => b.stores.flatMap((s) => [s.image_url, ...s.menu.map((i) => i.imageUrl)])),
);

/** Rows of menu_items, order_items and stores that still point at a bundled photo. */
export async function bundledPhotoRows(): Promise<number> {
  const { data } = await supabaseAdmin.rpc('bundled_photo_row_count').throwOnError();
  return data;
}

export async function migrateBundledPhotos(log: Logger): Promise<{ photos: number; rows: number }> {
  let photos = 0;
  let rows = 0;
  // The Data API returns at most 1000 references a call. A moved reference leaves the result, so each pass reads the
  // ones left; a pass that moves nothing (only photos whose file is missing are left) is the last.
  for (;;) {
    let moved = 0;
    for (const ref of (await supabaseAdmin.rpc('bundled_photo_refs').throwOnError()).data) {
      const n = await moveOne(ref, log);
      if (n === null) continue;
      photos += 1;
      moved += n;
    }
    rows += moved;
    if (moved === 0) return { photos, rows };
  }
}

/**
 * One store's bundled photo to its media copy: the rows moved, or null when the file of a row the seed does not own is
 * missing. A seed photo that cannot be read throws, so the seed fails instead of leaving its rows on /images/.
 */
async function moveOne(
  ref: { store_id: string; image_url: string },
  log: Logger,
): Promise<number | null> {
  const store = mediaStore();
  const name = BUNDLED.exec(ref.image_url)?.[1];
  const bytes = name
    ? await readFile(join(BUNDLED_DIR, name)).catch((err: unknown) => {
        if (SEED_OWNED.has(ref.image_url)) throw err;
        return null;
      })
    : null;
  if (!bytes) {
    log.warn({ storeId: ref.store_id, imageUrl: ref.image_url }, 'Bundled photo not found');
    return null;
  }
  const made = await makeVariants(ref.store_id, bytes);
  for (const { variant, bytes: webp } of made)
    await store.write(variant.key, webp, 'image/webp').catch((err: unknown) => {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    });
  const variants = made.map((m) => m.variant);
  const widest = variants[variants.length - 1];
  if (!widest) return null;
  const { data: moved } = await supabaseAdmin
    .rpc('move_bundled_photo', {
      p_store_id: ref.store_id,
      p_from: ref.image_url,
      p_to: store.publicPath(widest.key),
      p_variants: variants,
      p_actor: { type: 'SYSTEM' },
    })
    .throwOnError();
  return moved;
}

/** The seed's check before it changes anything: without a bucket its photos could not move, and nothing serves /images/. */
export function requireMediaStore(): void {
  if (env.MEDIA_STORAGE === 's3' && !env.MEDIA_BUCKET)
    throw new Error(
      'Set MEDIA_BUCKET (or MEDIA_STORAGE=local) to seed: the seed writes its photos to the media store.',
    );
}

/**
 * The seed's photos to the media store. A row the seed does not own (a test's /images/x.jpg) is only warned about; a
 * failed upload or an unreadable seed photo throws, and since production's first-time seed will not run twice, the
 * error names the command that finishes the move.
 */
export async function seedPhotos(log: Logger): Promise<void> {
  const { photos, rows } = await migrateBundledPhotos(log).catch((err: unknown) => {
    throw new Error(
      'The seed photos did not reach the media store: fix it, then run `pnpm run migrate:media` (add --production in production) to finish the move.',
      { cause: err },
    );
  });
  log.info({ photos, rows }, 'Bundled photos moved to media');
}
