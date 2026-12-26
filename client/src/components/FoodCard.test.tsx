import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { MenuItem } from '../types/api';
import { ItemDetailSheet } from '../features/menu/ItemDetailSheet';
import { FoodCard } from './FoodCard';

const item = (likedPercent: number | null) =>
  ({
    id: 'i1',
    category: 'Coffee',
    name: 'Cold Coffee',
    description: 'Chilled',
    price: 120,
    imageUrl: null,
    isAvailable: true,
    isPopular: false,
    stockQuantity: null,
    preorder: null,
    likedPercent,
  }) as unknown as MenuItem;

describe('liked share', () => {
  it.each([
    ['card', (i: MenuItem) => <FoodCard item={i} onOpen={() => {}} />],
    ['item sheet', (i: MenuItem) => <ItemDetailSheet item={i} onClose={() => {}} />],
  ])('%s: shows the share, 0 included, and nothing without one', (_, view) => {
    const rated = render(view(item(0)));
    expect(screen.getByText('0% liked')).toBeInTheDocument();
    rated.unmount();
    render(view(item(null)));
    expect(screen.queryByText(/liked/)).not.toBeInTheDocument();
  });
});
