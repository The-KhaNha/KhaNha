// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { photoSrcSet, VARIANT_WIDTHS } from './photo';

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
