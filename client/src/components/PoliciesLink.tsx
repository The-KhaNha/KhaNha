import { Link } from 'react-router-dom';

export type LegalLinkTarget = 'terms' | 'privacy' | 'policies';

const LINKS: { target: LegalLinkTarget; to: string; label: string }[] = [
  { target: 'terms', to: '/legal/terms', label: 'Terms' },
  { target: 'privacy', to: '/legal/privacy', label: 'Privacy' },
  { target: 'policies', to: '/policies', label: 'Policies and contact' },
];

/**
 * The foot of a public page: the terms, the privacy policy, and the rules an order follows with who to write to. A
 * legal page passes `current` to leave out the link to itself.
 */
export function PoliciesLink({ current }: { current?: LegalLinkTarget }) {
  return (
    <nav aria-label="Legal" className="mt-6">
      <ul className="flex flex-wrap justify-center gap-x-2">
        {LINKS.filter((l) => l.target !== current).map((l) => (
          <li key={l.target}>
            <Link
              to={l.to}
              className="inline-flex min-h-11 items-center rounded-control px-3 text-caption font-semibold text-muted underline underline-offset-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
