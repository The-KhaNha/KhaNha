// The seed's photo move (scripts/media-migration.ts seedPhotos, P3.3 PR 12b): every photo seed-data.ts names ships in
// scripts/seed-photos; a row the seed does not own (a test's /images/x.jpg left by an interrupted run) is skipped with a
// warning and never fails the seed; a failed move names the command that finishes it, since production's first-time
// seed will not run twice.
import { readdirSync, readFileSync } from 'node:fs';
import { pino } from 'pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { seedPhotos } from '../../scripts/media-migration';
import { makeVariants } from '../../src/jobs/media';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../src/utils/supabase', () => ({ supabaseAdmin: { rpc } }));

const answer = (data: unknown) => ({ throwOnError: () => Promise.resolve({ data }) });
const log = pino({ level: 'silent' });

beforeEach(() => {
  rpc.mockReset();
});

describe('seedPhotos', () => {
  it('ships every photo seed-data.ts names', () => {
    const named = [
      ...readFileSync('scripts/seed-data.ts', 'utf8').matchAll(/\/images\/([\w-]+\.jpg)/g),
    ].map((m) => m[1] ?? '');
    expect(named.length).toBeGreaterThan(0);
    const shipped = new Set(readdirSync('scripts/seed-photos'));
    expect(named.filter((name) => !shipped.has(name))).toEqual([]);
  });

  it("keeps every seed photo's variants within the photo budget (client/perf-budget.json)", async () => {
    const budget = (
      JSON.parse(readFileSync('../client/perf-budget.json', 'utf8')) as {
        photoVariantKb: Record<string, number>;
      }
    ).photoVariantKb;
    const over: string[] = [];
    for (const name of readdirSync('scripts/seed-photos'))
      for (const { variant, bytes } of await makeVariants(
        's',
        readFileSync(`scripts/seed-photos/${name}`),
      )) {
        const kb = budget[String(variant.width)];
        expect(kb, `a budget for ${variant.width}w`).toBeDefined();
        if (bytes.length > (kb ?? 0) * 1024)
          over.push(`${name} ${variant.width}w ${bytes.length} B`);
      }
    expect(over).toEqual([]);
  }, 60_000);

  it('skips a row it does not own with a warning instead of failing', async () => {
    const foreign = {
      store_id: 's',
      image_url: '/images/x.jpg',
      menu_rows: 1,
      order_rows: 0,
      store_rows: 0,
    };
    rpc.mockImplementation((name: string) => answer(name === 'bundled_photo_refs' ? [foreign] : 1));
    const warn = vi.spyOn(log, 'warn');
    await expect(seedPhotos(log)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ imageUrl: '/images/x.jpg' }),
      'Bundled photo not found',
    );
  });

  it('names the command that finishes a failed move', async () => {
    rpc.mockImplementation(() => ({ throwOnError: () => Promise.reject(new Error('offline')) }));
    await expect(seedPhotos(log)).rejects.toThrow(/pnpm run migrate:media/);
  });
});
