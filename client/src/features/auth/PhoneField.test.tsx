import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { PhoneField } from './PhoneField';

// P15: the country picker and the number box, joined into +<code><digits> for the server.
function Harness({ initial = '', external }: { initial?: string; external?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <PhoneField label="Phone" value={value} onChange={setValue} />
      <output data-testid="value">{value}</output>
      {external !== undefined && (
        <button type="button" onClick={() => setValue(external)}>
          Restore
        </button>
      )}
    </>
  );
}

const box = () => screen.getByLabelText('Phone');
const value = () => screen.getByTestId('value').textContent;

describe('PhoneField', () => {
  it('keeps a + being typed for a country not listed, and sends the whole number once digits follow', () => {
    render(<Harness />);
    fireEvent.change(box(), { target: { value: '+' } });
    expect(box()).toHaveValue('+');
    expect(value()).toBe('');
    fireEvent.change(box(), { target: { value: '+33 6 12 34 56 78' } });
    expect(value()).toBe('+33612345678');
  });

  it('a country picked after a number typed with its own + clears the box, and keeps the pick', () => {
    render(<Harness initial="+85512345678" />);
    fireEvent.click(screen.getByRole('button', { name: /country code/ }));
    fireEvent.click(
      within(screen.getByRole('listbox')).getByRole('option', { name: /United Kingdom/ }),
    );
    expect(box()).toHaveValue('');
    expect(value()).toBe('');
    fireEvent.change(box(), { target: { value: '7700 900123' } });
    expect(value()).toBe('+447700900123');
  });

  it('shows a number set from outside (a draft restored) afresh', () => {
    render(<Harness external="+919123456780" />);
    fireEvent.change(box(), { target: { value: '98765' } });
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(box()).toHaveValue('9123456780');
  });
});
