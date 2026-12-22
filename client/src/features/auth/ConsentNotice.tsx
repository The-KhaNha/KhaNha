import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * The consent sentence shown where an account can be created: Register's form, and "Continue with Google" on Login
 * (an account is made on the first Google sign-in). A sentence, never a ticked box: the action is the consent (DPDP
 * rule 4(9)). `action` completes "By …".
 */
export function ConsentNotice({ action }: { action: string }) {
  return (
    <p className="text-center text-caption text-muted">
      By {action}, you agree to our <ConsentLink to="/legal/terms">Terms of use</ConsentLink> and{' '}
      <ConsentLink to="/policies">order policies</ConsentLink>, and have read our{' '}
      <ConsentLink to="/legal/privacy">Privacy policy</ConsentLink>.
    </p>
  );
}

/** A link in the consent sentence. A new tab keeps what was typed in the form. */
function ConsentLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      target="_blank"
      className="inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
    >
      {children}
    </Link>
  );
}
