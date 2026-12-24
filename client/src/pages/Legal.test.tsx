import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { LEGAL_DOCUMENTS } from '../content/legal';
import { getShellConfig } from '../appShell';
import { LegalPage } from './Legal';

const renderPage = (name: keyof typeof LEGAL_DOCUMENTS) =>
  render(
    <MemoryRouter>
      <LegalPage name={name} />
    </MemoryRouter>,
  );

describe('LegalPage', () => {
  it.each(Object.keys(LEGAL_DOCUMENTS) as (keyof typeof LEGAL_DOCUMENTS)[])(
    'renders every section of %s as a heading, with its effective date',
    (name) => {
      const doc = LEGAL_DOCUMENTS[name];
      renderPage(name);
      expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(
        doc.sections.map((s) => s.heading),
      );
      expect(screen.getByText(/^Effective from \d{1,2} \w+ \d{4}$/)).toBeInTheDocument();
    },
  );

  it('renders a list block as a list', () => {
    renderPage('privacy');
    const section = screen.getByRole('heading', { name: 'What we collect' }).closest('section');
    expect(within(section!).getAllByRole('listitem').length).toBeGreaterThan(3);
  });

  it('links to the other documents and not to itself', () => {
    renderPage('terms');
    const nav = screen.getByRole('navigation', { name: 'Legal' });
    expect(within(nav).queryByRole('link', { name: 'Terms' })).toBeNull();
    expect(within(nav).getByRole('link', { name: 'Privacy' })).toHaveAttribute(
      'href',
      '/legal/privacy',
    );
    expect(within(nav).getByRole('link', { name: 'Policies and contact' })).toHaveAttribute(
      'href',
      '/policies',
    );
  });

  it('gets its h1 from the shell: each route is titled with its document', () => {
    for (const [name, doc] of Object.entries(LEGAL_DOCUMENTS))
      expect(getShellConfig(`/legal/${name}`).title).toBe(doc.title);
  });
});
