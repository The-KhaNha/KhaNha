import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { NavRow } from './NavRow';

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <NavRow to="/admin/stores" icon={<svg />} label="Stores" hint="Open and closed" count="3" />
    </MemoryRouter>,
  );
  return screen.getByRole('link', { name: /Stores/ });
}

describe('NavRow', () => {
  it('links to its target and shows the hint and count', () => {
    const link = renderAt('/admin');
    expect(link).toHaveAttribute('href', '/admin/stores');
    expect(link).toHaveTextContent('Open and closed');
    expect(link).toHaveTextContent('3');
    expect(link).not.toHaveAttribute('aria-current');
  });

  it('marks itself as the current page on its own route', () => {
    expect(renderAt('/admin/stores')).toHaveAttribute('aria-current', 'page');
  });
});
