import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flyToCart } from './flyToCart';

// The flying clone is 28px: it must reuse the photo the card already shows (its 400w variant), never fetch the item's
// widest URL (~100 KB on a slow phone, which the cart then reuses at 72px).
const rect = { left: 10, top: 10, width: 100, height: 100 } as DOMRect;

function card(currentSrc: string | null): HTMLElement {
  const source = document.createElement('span');
  source.getBoundingClientRect = () => rect;
  source.animate = vi.fn() as unknown as HTMLElement['animate'];
  if (currentSrc !== null) {
    const img = document.createElement('img');
    Object.defineProperty(img, 'currentSrc', { value: currentSrc });
    source.appendChild(img);
  }
  document.body.appendChild(source);
  return source;
}

beforeEach(() => {
  const target = document.createElement('button');
  target.setAttribute('data-cart-target', '');
  target.getBoundingClientRect = () => ({ ...rect, left: 300 }) as DOMRect;
  document.body.appendChild(target);
  HTMLElement.prototype.animate = vi.fn(() => ({ onfinish: null, oncancel: null })) as never;
});

afterEach(() => {
  document.body.innerHTML = '';
});

const flight = () => document.querySelector<HTMLElement>('[data-flight]');

describe('flyToCart', () => {
  it("paints the clone with the card's loaded photo, not the widest URL", () => {
    const small = '/media/stores/s/variants/0123456789abcdef-400.webp';
    flyToCart(card(small), '/media/stores/s/variants/0123456789abcdef-900.webp');
    expect(flight()?.style.background).toContain(small);
  });

  it('falls back to the item URL when the card shows no photo yet', () => {
    const wide = '/media/stores/s/variants/0123456789abcdef-900.webp';
    flyToCart(card(null), wide);
    expect(flight()?.style.background).toContain(wide);
  });
});
