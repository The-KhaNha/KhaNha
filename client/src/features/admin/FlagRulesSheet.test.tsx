import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// More cafés than SEARCH_FROM, so the search box shows too.
const stores = vi.hoisted(() => ({
  fetchStores: vi.fn().mockResolvedValue({
    stores: Array.from({ length: 9 }, (_, i) => ({
      id: `s${i}`,
      name: `Café ${i}`,
      brand: { name: 'Chai' },
    })),
  }),
}));
vi.mock('../../services/stores', () => stores);
const { FlagRulesSheet } = await import('./FlagRulesSheet');

describe('FlagRulesSheet', () => {
  it('disables each control itself, not only its fieldset, for parts a switch cannot use', async () => {
    render(
      <FlagRulesSheet
        flag={{
          key: 'pickup_qr',
          description: '',
          enabled: true,
          clientVisible: true,
          rules: {},
          supportedRules: [],
          updatedAt: '2026-12-16T10:00:00Z',
          updatedBy: null,
          updatedByName: null,
        }}
        onSave={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const sheet = screen.getByRole('dialog');
    await within(sheet).findByRole('checkbox', { name: 'Chai: Café 0' });
    // The attribute, not toBeDisabled(): the focus trap selects `input:not([disabled])`, which a disabled
    // fieldset alone does not satisfy.
    for (const control of [
      ...within(sheet).getAllByRole('checkbox'),
      within(sheet).getByRole('searchbox'),
      within(sheet).getByLabelText('Percentage of signed-in people'),
    ])
      expect(control).toHaveAttribute('disabled');
  });
});
