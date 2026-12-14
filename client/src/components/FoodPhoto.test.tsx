import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FoodPhoto, FoodPhotoGate } from './FoodPhoto';

describe('FoodPhotoGate', () => {
  it('holds every photo inside: the box renders, the image does not download yet', () => {
    const { container, rerender } = render(
      <FoodPhotoGate held>
        <FoodPhoto src="/images/espresso.jpg" alt="Espresso" className="h-28 w-28" />
      </FoodPhotoGate>,
    );
    expect(container.querySelector('[data-food-photo]')).not.toBeNull();
    expect(container.querySelector('img')).toBeNull();

    rerender(
      <FoodPhotoGate held={false}>
        <FoodPhoto src="/images/espresso.jpg" alt="Espresso" className="h-28 w-28" />
      </FoodPhotoGate>,
    );
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/images/espresso.jpg');
  });

  it('never holds a photo outside a gate', () => {
    const { container } = render(<FoodPhoto src="/images/espresso.jpg" alt="Espresso" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/images/espresso.jpg');
  });
});

describe('FoodPhoto srcSet', () => {
  it("offers an uploaded photo's own sizes", () => {
    const srcSet =
      '/media/stores/s/variants/a-400.webp 400w, /media/stores/s/variants/a-900.webp 900w';
    const { container } = render(
      <FoodPhoto src="/media/stores/s/variants/a-900.webp" srcSet={srcSet} sizes="112px" />,
    );
    expect(container.querySelector('img')?.getAttribute('srcset')).toBe(srcSet);
  });

  it('derives the sizes of a media photo known only by its widest variant (a cart line, an order item)', () => {
    const base = '/media/stores/s/variants/0123456789abcdef';
    const { container } = render(<FoodPhoto src={`${base}-900.webp`} srcSet={null} />);
    expect(container.querySelector('img')?.getAttribute('srcset')).toBe(
      `${base}-400.webp 400w, ${base}-900.webp 900w`,
    );
  });
});
