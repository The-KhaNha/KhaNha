import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MenuItem } from '../types/api';
import { PopularRail } from './PopularRail';

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('IntersectionObserver', NoopObserver);

const item = (i: number): MenuItem => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  category: 'Coffee',
  name: `Item ${i}`,
  description: 'Tasty',
  price: 100 + i,
  imageUrl: `/images/item-${i}.jpg`,
  diet: null,
  isAvailable: true,
  isPopular: true,
  sortOrder: i,
  stockQuantity: null,
  preorder: null,
  likedPercent: null,
});

describe('PopularRail photos', () => {
  // A rail is wider than the screen: photos off to the right wait until scrolled near, so on a slow link they never
  // share it with the ones in view (the 22 December 2026 Slow 4G audit).
  it('loads only the first cards a phone shows at once, the rest lazily', () => {
    const { container } = render(
      <PopularRail id="popular" items={[0, 1, 2, 3, 4].map(item)} onOpen={() => undefined} />,
    );
    const loading = [...container.querySelectorAll('img')].map((img) =>
      img.getAttribute('loading'),
    );
    expect(loading).toEqual(['eager', 'eager', 'lazy', 'lazy', 'lazy']);
  });
});
