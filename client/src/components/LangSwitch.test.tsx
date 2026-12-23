import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLang } from '../lib/i18n';
import { LangSwitch } from './LangSwitch';

const reloadPage = vi.hoisted(() => vi.fn());
vi.mock('../lib/reloadPage', () => ({ reloadPage }));

afterEach(() => {
  useLang.setState({ lang: 'en', failures: 0 });
  localStorage.clear();
  reloadPage.mockClear();
});

describe('LangSwitch', () => {
  // WCAG 3.1.2: a name in another language than its page is marked, the English one too (the group is bilingual).
  it('is one group naming both languages in their own script, each marked with its own lang', () => {
    render(<LangSwitch />);
    const group = screen.getByRole('group', { name: 'Language / भाषा' });
    expect(group).toContainElement(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('lang', 'en');
    expect(screen.getByRole('button', { name: 'हिन्दी' })).toHaveAttribute('lang', 'hi');
  });

  // A phone at 200% text has no room for "English | हिन्दी": the visible text is short, the name stays whole, and the
  // visible text is part of the name (WCAG 2.5.3: someone who says what they see is understood).
  it('shows short labels and keeps each full name as the accessible name', () => {
    render(<LangSwitch />);
    expect(screen.getByRole('button', { name: 'English' })).toHaveTextContent(/^EN$/);
    expect(screen.getByRole('button', { name: 'हिन्दी' })).toHaveTextContent(/^हि$/);
    expect('English'.toLowerCase()).toContain('EN'.toLowerCase());
    expect('हिन्दी').toContain('हि');
  });

  it('presses the language in force and nothing else', () => {
    render(<LangSwitch />);
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'हिन्दी' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('saves the choice for this device and follows it back', () => {
    render(<LangSwitch />);
    fireEvent.click(screen.getByRole('button', { name: 'हिन्दी' }));
    expect(useLang.getState().lang).toBe('hi');
    expect(screen.getByRole('button', { name: 'हिन्दी' })).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(localStorage.getItem('khanha_lang') ?? '{}')).toMatchObject({
      state: { lang: 'hi' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(useLang.getState().lang).toBe('en');
  });

  it('keeps every tap target at least 44px tall and wide, and every control a plain button', () => {
    render(<LangSwitch />);
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveAttribute('type', 'button');
      expect(button.className).toContain('min-h-11');
      expect(button.className).toContain('min-w-11');
    }
  });
});

// CodeRabbit on #260: an older browser can keep a failed import cached, so tapping Hindi again fetches nothing new.
// A page reload is the way out; the saved choice survives it, and the first failure is left to the ordinary retry.
describe('LangSwitch after the Hindi chunk failed again', () => {
  const reload = () => screen.queryByRole('button', { name: /Reload the page/ });

  it('offers a reload once a retry has failed too, and the tap reloads the page', () => {
    useLang.setState({ lang: 'hi', failures: 2 });
    render(<LangSwitch />);
    fireEvent.click(reload()!);
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(reload()).toHaveAttribute('type', 'button');
    expect(reload()!.className).toContain('min-h-11');
    // The choice is untouched: the reloaded page asks for Hindi again.
    expect(useLang.getState().lang).toBe('hi');
  });

  it('offers nothing after one failure, once Hindi loaded, or when English is the choice', () => {
    useLang.setState({ lang: 'hi', failures: 1 });
    const { rerender } = render(<LangSwitch />);
    expect(reload()).toBeNull();
    useLang.setState({ lang: 'hi', failures: 0 });
    rerender(<LangSwitch />);
    expect(reload()).toBeNull();
    useLang.setState({ lang: 'en', failures: 3 });
    rerender(<LangSwitch />);
    expect(reload()).toBeNull();
  });
});
