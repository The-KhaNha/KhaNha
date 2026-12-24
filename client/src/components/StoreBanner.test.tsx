import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BannerSlide } from '../types/api';
import { StoreBanner } from './StoreBanner';

const slide = (extra: Partial<BannerSlide> = {}): BannerSlide => ({
  id: 'a1',
  kind: 'SPECIAL',
  title: 'Paneer roll',
  body: 'Today only',
  imageUrl: null,
  menuItemId: null,
  orderWindowRunId: null,
  ...extra,
});
const dot = (n: number, of: number) => screen.getByRole('button', { name: `Slide ${n} of ${of}` });

describe('StoreBanner', () => {
  beforeEach(() => {
    localStorage.clear();
    // jsdom has no element scrolling; the banner only asks for it.
    Element.prototype.scrollTo = vi.fn();
  });

  it('draws nothing, and reserves no space, without slides', () => {
    const { container } = render(<StoreBanner slides={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ['CLOSING_SOON', 'Closing soon'],
    ['PREORDER', 'Pre-order'],
    ['OPEN_LATE', 'Open late'],
    ['SPECIAL', "Today's special"],
    ['HOLIDAY', 'Holiday special'],
    ['ANNOUNCEMENT', 'News'],
    ['PROMOTION', 'Promoted'],
    ['TRENDING', 'Trending'],
    ['NEW', 'New'],
  ] as const)('labels a %s slide "%s"', (kind, label) => {
    render(<StoreBanner slides={[slide({ kind })]} />);
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText('Paneer roll')).toBeInTheDocument();
  });

  it('moves with the arrow keys and the dots, never on its own', () => {
    render(<StoreBanner slides={[slide(), slide({ id: 'b2', title: 'Diwali menu' })]} />);
    expect(dot(1, 2)).toHaveAttribute('aria-current', 'true');
    const list = screen.getByRole('list', { name: 'Slides, use the arrow keys to move' });
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(dot(2, 2)).toHaveAttribute('aria-current', 'true');
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(dot(2, 2)).toHaveAttribute('aria-current', 'true');
    fireEvent.click(dot(1, 2));
    expect(dot(1, 2)).toHaveAttribute('aria-current', 'true');
  });

  // /break (23 Dec): the dots were 32x44 px, under the 44 px tap target (CLAUDE.md §2b).
  it('gives every dot a 44 x 44 px tap target', () => {
    render(<StoreBanner slides={[slide(), slide({ id: 'b2', title: 'Diwali menu' })]} />);
    for (const n of [1, 2]) expect(dot(n, 2)).toHaveClass('h-11', 'w-11');
    // Eight dots (352 px) exceed the 328 px column at 360 px: they wrap instead of shrinking.
    expect(dot(1, 2).parentElement).toHaveClass('flex-wrap');
  });

  it('reserves an aspect box for the photo, so a late image shifts nothing', () => {
    const { container } = render(
      <StoreBanner slides={[slide({ imageUrl: 'https://x.test/p.jpg' })]} />,
    );
    expect(container.querySelector('.aspect-\\[4\\/3\\]')).not.toBeNull();
  });

  it('opens the slide item only where the page can', () => {
    const onOpenItem = vi.fn();
    const { rerender } = render(<StoreBanner slides={[slide({ menuItemId: 'm1' })]} />);
    expect(screen.queryByRole('button', { name: 'Order now' })).not.toBeInTheDocument();
    rerender(<StoreBanner slides={[slide({ menuItemId: 'm1' })]} onOpenItem={onOpenItem} />);
    fireEvent.click(screen.getByRole('button', { name: 'Order now' }));
    expect(onOpenItem).toHaveBeenCalledWith('m1');
  });

  it('hides a posted slide for good on this device, but never an automatic one', () => {
    const slides = [slide(), slide({ id: 'run:1', kind: 'PREORDER', title: 'Lunch boxes' })];
    const { unmount } = render(<StoreBanner slides={slides} />);
    const special = screen.getByText('Paneer roll').closest('li')!;
    fireEvent.click(within(special).getByRole('button', { name: 'Hide this' }));
    expect(screen.queryByText('Paneer roll')).not.toBeInTheDocument();
    const preorder = screen.getByText('Lunch boxes').closest('li')!;
    expect(within(preorder).queryByRole('button', { name: 'Hide this' })).not.toBeInTheDocument();
    unmount();
    render(<StoreBanner slides={slides} />);
    expect(screen.queryByText('Paneer roll')).not.toBeInTheDocument();
    expect(screen.getByText('Lunch boxes')).toBeInTheDocument();
  });

  it('shows every slide in the editor preview, hidden or not, with nothing to hide', () => {
    localStorage.setItem('khanha_banner_dismissed', JSON.stringify(['a1']));
    render(<StoreBanner slides={[slide()]} preview />);
    expect(screen.getByText('Paneer roll')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide this' })).not.toBeInTheDocument();
  });

  it('survives storage that holds junk', () => {
    localStorage.setItem('khanha_banner_dismissed', '{not json');
    render(<StoreBanner slides={[slide()]} />);
    expect(screen.getByText('Paneer roll')).toBeInTheDocument();
  });
});
