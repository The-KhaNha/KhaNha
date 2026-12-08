import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useLang } from '../lib/i18n';
import { LangSwitch } from './LangSwitch';

afterEach(() => {
  useLang.setState({ lang: 'en' });
  localStorage.clear();
});

describe('LangSwitch', () => {
  it('is one group naming both languages in their own script, the Hindi one marked lang="hi"', () => {
    render(<LangSwitch />);
    const group = screen.getByRole('group', { name: 'Language / भाषा' });
    expect(group).toContainElement(screen.getByRole('button', { name: 'English' }));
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
    expect(JSON.parse(localStorage.getItem('fp_lang') ?? '{}')).toMatchObject({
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
