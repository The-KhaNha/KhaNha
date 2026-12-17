import { Link } from 'react-router-dom';

/** The foot of a public page: the rules an order follows and who to write to (`/policies`). */
export function PoliciesLink() {
  return (
    <p className="mt-6 text-center">
      <Link
        to="/policies"
        className="inline-flex min-h-11 items-center rounded-control px-3 text-caption font-semibold text-muted underline underline-offset-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        Policies and contact
      </Link>
    </p>
  );
}
