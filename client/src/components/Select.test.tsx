import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Select, type SelectOption } from './Select';

const options: SelectOption[] = [
  { value: 'x', label: 'Loose' },
  { value: 'a', label: 'Apple', group: 'Fruit' },
  { value: 'b', label: 'Banana', group: 'Fruit' },
  { value: 'c', label: 'Carrot', group: 'Root veg' },
];

function Harness({ onChange = vi.fn() }: { onChange?: (v: string) => void }) {
  const [value, setValue] = useState('x');
  return (
    <div>
      <Select
        label="Food"
        value={value}
        options={options}
        onChange={(v) => {
          setValue(v);
          onChange(v);
        }}
      />
      <button type="button">outside</button>
    </div>
  );
}

const trigger = () => screen.getByRole('button', { name: /^Food / });
const list = () => screen.getByRole('listbox', { name: 'Food' });

describe('Select', () => {
  it('names itself by label then value and opens a grouped listbox', () => {
    render(<Harness />);
    expect(trigger()).toHaveAccessibleName('Food Loose');
    expect(trigger()).toHaveAttribute('aria-haspopup', 'listbox');
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger());
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('option')).toHaveLength(4);
    expect(
      screen.getByRole('group', { name: 'Fruit' }).querySelectorAll('[role=option]'),
    ).toHaveLength(2);
    // A brand name with a space still names its group (aria-labelledby splits ids on spaces).
    expect(screen.getByRole('group', { name: 'Root veg' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Loose' })).toHaveAttribute('aria-selected', 'true');
    expect(list()).toHaveFocus();
  });

  it('picks with the pointer and returns focus to the button', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('option', { name: 'Banana' }));
    expect(onChange).toHaveBeenCalledWith('b');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger()).toHaveAccessibleName('Food Banana');
    expect(trigger()).toHaveFocus();
  });

  it('moves with arrows, Home and End and picks with Enter', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
    expect(list()).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { name: 'Loose' }).id,
    );
    fireEvent.keyDown(list(), { key: 'ArrowDown' });
    expect(list()).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { name: 'Apple' }).id,
    );
    fireEvent.keyDown(list(), { key: 'End' });
    expect(list()).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { name: 'Carrot' }).id,
    );
    fireEvent.keyDown(list(), { key: 'Home' });
    fireEvent.keyDown(list(), { key: 'ArrowUp' });
    expect(list()).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { name: 'Loose' }).id,
    );
    fireEvent.keyDown(list(), { key: 'c' });
    fireEvent.keyDown(list(), { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('c');
  });

  it('Escape closes without choosing and returns focus', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(trigger());
    fireEvent.keyDown(list(), { key: 'ArrowDown' });
    fireEvent.keyDown(list(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger()).toHaveFocus();
  });

  it('closes on a press outside', () => {
    render(<Harness />);
    fireEvent.click(trigger());
    fireEvent.pointerDown(screen.getByRole('button', { name: 'outside' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('closes when the page scrolls or resizes, but not when the list itself scrolls', () => {
    render(<Harness />);
    fireEvent.click(trigger());
    fireEvent.scroll(list());
    expect(list()).toBeInTheDocument();
    fireEvent.scroll(document);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    fireEvent.click(trigger());
    fireEvent(window, new Event('resize'));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('shows the placeholder when the value matches no option', () => {
    render(
      <Select label="Food" value="" options={options} onChange={() => {}} placeholder="Pick one" />,
    );
    expect(trigger()).toHaveAccessibleName('Food Pick one');
  });
});
