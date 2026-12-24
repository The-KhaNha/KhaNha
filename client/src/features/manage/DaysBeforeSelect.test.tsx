import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DaysBeforeSelect } from './DaysBeforeSelect';
import { PRE_ORDER_LIMITS } from './preOrderRules';

const optionsFor = (value: number) => {
  render(<DaysBeforeSelect label="Orders open" value={value} onChange={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /^Orders open / }));
  return screen.getAllByRole('option').map((o) => o.textContent);
};

describe('DaysBeforeSelect', () => {
  it('offers the same day to the limit', () => {
    expect(optionsFor(0)).toHaveLength(PRE_ORDER_LIMITS.daysBeforeMax + 1);
  });

  it('shows a stored value past the limit as it is, and no day between that the API would refuse', () => {
    const options = optionsFor(20);
    expect(options).toHaveLength(PRE_ORDER_LIMITS.daysBeforeMax + 2);
    expect(options).toContain('20 days before');
    expect(options).not.toContain('19 days before');
  });
});
