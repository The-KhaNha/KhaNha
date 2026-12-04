import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { TopBar } from './TopBar';

const renderBar = () =>
  render(
    <MemoryRouter initialEntries={['/a', '/b']} initialIndex={1}>
      <Routes>
        <Route path="/a" element={<p>Page A</p>} />
        <Route path="/b" element={<TopBar title="B" backTo="/home" />} />
        <Route path="/home" element={<p>Parent page</p>} />
      </Routes>
    </MemoryRouter>,
  );

afterEach(() => window.history.replaceState(null, ''));

describe('TopBar back arrow', () => {
  it('goes back in history when this tab has some', () => {
    window.history.replaceState({ idx: 2 }, '');
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Page A')).toBeInTheDocument();
  });

  it("goes to the route's parent when the tab has no history (a deep link)", () => {
    window.history.replaceState({ idx: 0 }, '');
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Parent page')).toBeInTheDocument();
  });
});
