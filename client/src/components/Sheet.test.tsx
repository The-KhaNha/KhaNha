import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Select } from './Select';
import { Sheet } from './Sheet';

describe('Sheet: Escape', () => {
  it('leaves the sheet open while a list inside uses the key, then closes it', () => {
    const onClose = vi.fn();
    render(
      <Sheet labelledBy="t" onClose={onClose}>
        <h2 id="t">Title</h2>
        <Select label="Kind" value="a" options={[{ value: 'a', label: 'A' }]} onChange={() => {}} />
      </Sheet>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Kind/ }));
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole('button', { name: /Kind/ }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Sheet: width', () => {
  it('is a narrow dialog unless asked to be wide', () => {
    const sheet = (width?: 'wide') => (
      <Sheet labelledBy="t" onClose={() => {}} width={width}>
        <h2 id="t">Title</h2>
      </Sheet>
    );
    const { rerender } = render(sheet());
    expect(screen.getByRole('dialog')).toHaveClass('md:max-w-[420px]');
    rerender(sheet('wide'));
    expect(screen.getByRole('dialog')).toHaveClass('md:max-w-2xl');
    expect(screen.getByRole('dialog')).not.toHaveClass('md:max-w-[420px]');
  });
});
