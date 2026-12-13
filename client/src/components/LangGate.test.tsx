import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadCatalog, useLang, useT } from '../lib/i18n';
import { LangGate } from './LangGate';
import { LangSwitch } from './LangSwitch';

// The chunk is held back until a test lets it go, to see what the page does while Hindi is still on its way.
const chunk = vi.hoisted(() => {
  let release: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { ready, release: () => release() };
});
vi.mock('../i18n/hi', async () => {
  await chunk.ready;
  return { default: { Save: 'सहेजें' } };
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

describe('LangGate', () => {
  it('renders English at once, with no placeholder and no lang attribute', () => {
    const { container } = render(
      <LangGate>
        <Probe />
      </LangGate>,
    );
    expect(screen.getByText('Save')).toBeInTheDocument();
    expect(container.querySelector('[lang]')).toBeNull();
    expect(screen.queryByLabelText(/Loading/)).toBeNull();
  });

  // Review focus 4: a half-written form must survive the switch, even while the Hindi chunk is still downloading.
  it('keeps the page, its typed text and its focus mounted through a switch, before and after the chunk lands', async () => {
    render(
      <LangGate>
        <LangSwitch />
        <Probe />
      </LangGate>,
    );
    const note = screen.getByLabelText('Note');
    fireEvent.change(note, { target: { value: 'abc' } });
    note.focus();

    fireEvent.click(screen.getByRole('button', { name: 'हिन्दी' }));
    // Still on its way: the English page stays, untouched.
    expect(screen.getByLabelText('Note')).toBe(note);
    expect(screen.getByText('Save')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Loading/)).toBeNull();

    chunk.release();
    expect(await screen.findByText('सहेजें')).toBeInTheDocument();
    expect(screen.getByLabelText('Note')).toBe(note);
    expect(note).toHaveValue('abc');
    expect(note).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByText('Save')).toBeInTheDocument();
    expect(screen.getByLabelText('Note')).toBe(note);
    expect(note).toHaveValue('abc');
  });

  it('marks the Hindi page lang="hi", and with the chunk already loaded shows no placeholder on a later mount', async () => {
    // Loaded here, not by an earlier test: this one must pass alone.
    chunk.release();
    await loadCatalog('hi');
    useLang.setState({ lang: 'hi' });
    const { container } = render(
      <LangGate>
        <Probe />
      </LangGate>,
    );
    expect(screen.getByText('सहेजें')).toBeInTheDocument();
    expect(container.querySelector('[lang="hi"]')).not.toBeNull();
    expect(screen.queryByLabelText(/Loading/)).toBeNull();
  });

  // Review focus 5: the shared components of customer pages call useT() too, with no gate above them.
  it('leaves a component outside any gate in English while this device saved Hindi', () => {
    useLang.setState({ lang: 'hi' });
    render(<Probe />);
    expect(screen.getByText('Save')).toBeInTheDocument();
  });
});
