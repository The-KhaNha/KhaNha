// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  photoSrcSet,
  photoVariants,
  sharperPhotosAllowed,
  sharperVariant,
  VARIANT_WIDTHS,
} from './photo';

const cover = '/media/stores/0b6f2c1e-1111-4222-8333-944455556666/variants/0123456789abcdef';

describe('photoSrcSet', () => {
  it("offers a cover's 400px variant beside the 900px one it stores", () => {
    expect(photoSrcSet(`${cover}-900.webp`)).toBe(`${cover}-400.webp 400w, ${cover}-900.webp 900w`);
  });

  it('leaves every other URL alone', () => {
    for (const src of [
      `${cover}-400.webp`,
      '/images/cafe-cover.jpg',
      'https://elsewhere.example/media/stores/x/variants/0123456789abcdef-900.webp',
      '/media/stores/../variants/0123456789abcdef-900.webp',
    ])
      expect(photoSrcSet(src)).toBeUndefined();
  });

  it('names the widths the worker makes (server MEDIA_VARIANTS.widths)', () => {
    const limits = readFileSync(`${process.cwd()}/../server/src/schemas/limits.ts`, 'utf8');
    const widths = /MEDIA_VARIANTS[\s\S]*?widths: \[([\d, ]+)\]/.exec(limits)?.[1];
    expect(widths?.split(',').map(Number)).toEqual([...VARIANT_WIDTHS]);
  });
});

describe('photoVariants', () => {
  it("reads a photo's own srcset, narrowest first", () => {
    expect(photoVariants('/x-900.webp', '/x-900.webp 900w, /x-400.webp 400w')).toEqual([
      { url: '/x-400.webp', width: 400 },
      { url: '/x-900.webp', width: 900 },
    ]);
  });

  it('derives them from the widest variant, and knows none for any other URL', () => {
    const base = `/media/stores/s/variants/${'a'.repeat(16)}`;
    expect(photoVariants(`${base}-900.webp`).map((v) => v.width)).toEqual([...VARIANT_WIDTHS]);
    expect(photoVariants('/images/espresso.jpg')).toEqual([]);
  });
});

describe('sharperVariant', () => {
  const variants = [
    { url: '/a-400.webp', width: 400 },
    { url: '/a-900.webp', width: 900 },
  ];

  it.each([
    ['a 112px card on a 3x screen', 112, 3, null],
    ['a 188px rail card on a 2x screen', 188, 2, null],
    ['a 188px rail card on a 3x screen', 188, 3, '/a-900.webp'],
    ['a 328px cover on a 2x screen', 328, 2, '/a-900.webp'],
    ['the 360px item sheet on a 3x screen (more than the widest)', 360, 3, '/a-900.webp'],
    ['a box not laid out yet', 0, 3, null],
  ])('%s → %s', (_case, width, dpr, url) => {
    expect(sharperVariant(variants, width, dpr)?.url ?? null).toBe(url);
  });

  it('has nothing to offer a photo with one file', () => {
    expect(sharperVariant([variants[0]!], 328, 3)).toBeNull();
  });
});

describe('sharperPhotosAllowed', () => {
  const setConnection = (connection: object | undefined) =>
    Object.defineProperty(navigator, 'connection', { value: connection, configurable: true });
  afterEach(() => setConnection(undefined));

  it.each([
    [undefined, true],
    [{ effectiveType: '4g' }, true],
    [{ effectiveType: '3g' }, true],
    [{ effectiveType: '2g' }, false],
    [{ effectiveType: 'slow-2g' }, false],
    [{ effectiveType: '4g', saveData: true }, false],
  ])('connection %o → %s', (connection, allowed) => {
    setConnection(connection);
    expect(sharperPhotosAllowed()).toBe(allowed);
  });
});
