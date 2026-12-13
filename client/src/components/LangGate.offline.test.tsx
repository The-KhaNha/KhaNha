import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLang, useT } from '../lib/i18n';
import { LangGate } from './LangGate';
import { LangSwitch } from './LangSwitch';

vi.mock('../i18n/hi', () => {
  throw new Error('offline');
});

function Probe() {
  const t = useT();
  return (
    <>
      <p>{t('Save')}</p>
      <input aria-label="Note" />
    </>
  );
}

afterEach(() => {
  useLang.setState({ lang: 'en' });
  localStorage.clear();
});

// Review focus 1: the chunk cannot be fetched on a flaky connection. Staff still need their board.
describe('LangGate when the Hindi chunk cannot load', () => {
  it('renders the page in English, keeps the saved choice, and does not label English text as Hindi', async () => {
    useLang.setState({ lang: 'hi' });
    const { container } = render(
      <LangGate>
        <Probe />
      </LangGate>,
    );
    expect(await screen.findByText('Save')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Loading/)).toBeNull();
    expect(useLang.getState().lang).toBe('hi');
    expect(container.querySelector('[lang="hi"]')).toBeNull();
  });

  it('keeps a page that is already up when a switch to Hindi fails', async () => {
    render(
      <LangGate>
        <LangSwitch />
        <Probe />
      </LangGate>,
    );
    const note = screen.getByLabelText('Note');
    fireEvent.change(note, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'हिन्दी' }));
    expect(await screen.findByText('Save')).toBeInTheDocument();
    expect(screen.getByLabelText('Note')).toBe(note);
    expect(note).toHaveValue('abc');
  });
});
