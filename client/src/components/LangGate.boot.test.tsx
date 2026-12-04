import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLang, useT } from '../lib/i18n';
import { LangGate } from './LangGate';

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
  return <p>{useT()('Save')}</p>;
}

afterEach(() => {
  useLang.setState({ lang: 'en' });
  localStorage.clear();
});

describe('LangGate on a first visit with Hindi saved', () => {
  it('shows a loading placeholder, not English, until the chunk arrives, then the Hindi page', async () => {
    useLang.setState({ lang: 'hi' });
    const { container } = render(
      <LangGate>
        <Probe />
      </LangGate>,
    );
    expect(screen.getByLabelText(/Loading/)).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText('Save')).toBeNull();

    chunk.release();
    expect(await screen.findByText('सहेजें')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Loading/)).toBeNull();
    expect(container.querySelector('[lang="hi"]')).not.toBeNull();
  });
});
