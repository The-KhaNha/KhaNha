import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { OrderItem } from '../../types/api';
import { OrderLine } from './OrderLine';

const item: OrderItem = {
  id: 'l1',
  menuItemId: 'i1',
  name: 'Cold Coffee',
  unitPrice: 120,
  quantity: 2,
  lineTotal: 240,
  note: 'No sugar',
  modifiers: [{ optionId: 'l', groupName: 'Size', optionName: 'Large', priceDelta: 20 }],
};

const line = (props: Partial<Parameters<typeof OrderLine>[0]> = {}) => (
  <ul>
    <OrderLine item={item} size="tile" {...props} />
  </ul>
);

describe('OrderLine', () => {
  it.each(['tile', 'sheet'] as const)(
    'shows quantity, name, options and note at %s size',
    (size) => {
      render(line({ size }));
      expect(screen.getByRole('listitem')).toHaveTextContent('2 × Cold Coffee');
      expect(screen.getByText('Large')).toHaveClass(size === 'sheet' ? 'text-lead' : 'text-body');
      // <bdi>: typed by the customer.
      expect(screen.getByText('No sugar').tagName).toBe('BDI');
      expect(screen.getByText('2 ×')).toHaveClass(size === 'sheet' ? 'text-title' : 'text-xl');
    },
  );

  it('shows a photo only when asked, with the placeholder for a dish that has none', () => {
    const { container, rerender } = render(line());
    expect(container.querySelector('[data-food-photo]')).toBeNull();
    rerender(line({ photo: true, item: { ...item, imageUrl: null } }));
    expect(container.querySelector('[data-food-photo]')).not.toBeNull();
    expect(container.querySelector('img')).toBeNull();
    rerender(line({ photo: true, item: { ...item, imageUrl: '/media/a/900.webp' } }));
    expect(container.querySelector('img')).not.toBeNull();
  });

  it('shows the line price only when asked', () => {
    const { rerender } = render(line());
    expect(screen.queryByText(/240/)).toBeNull();
    rerender(line({ price: true }));
    expect(screen.getByText(/240/)).toBeInTheDocument();
  });
});
