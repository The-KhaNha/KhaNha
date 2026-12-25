import type { ReactNode } from 'react';
import { Card } from '../components/Card';
import { PoliciesLink } from '../components/PoliciesLink';
import { ErrorState } from '../components/ErrorState';
import { Skeleton } from '../components/Skeleton';
import { useAuthStore } from '../features/auth/authStore';
import { OfficerComplaints } from '../features/complaints/OfficerComplaints';
import { useConfig, useConfigState } from '../features/config/useConfig';

/**
 * `/policies`: the rules an order follows, in plain words, and who answers for them (P7-B.7). Public, on every host.
 * It says only what the app does today, and its numbers and names come from the config, never from this file; the
 * grievance officer's 48 hours and one month are the law's (E-Commerce Rules 2020, rule 4(5)).
 */
export function PoliciesPage() {
  const { legal, isLoading, error, retry } = useConfigState();
  const signedIn = useAuthStore((s) => s.user !== null);
  // The most a café may keep when the customer cancels; a café's own fault is always refunded in full
  // (server domain/cancellation.ts).
  const maxFee = useConfig().limits.maxCancellationFeePercent;

  if (isLoading)
    return (
      <div className="space-y-4 pt-4" aria-busy aria-label="Loading policies">
        {[0, 1, 2].map((i) => (
          <Card key={i} padding="lg">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="mt-4 h-4 w-full" />
            <Skeleton className="mt-3 h-4 w-5/6" />
          </Card>
        ))}
      </div>
    );
  if (!legal)
    return (
      <ErrorState
        title="Unable to load the policies."
        message={error?.message ?? 'Please try again in a moment.'}
        onRetry={retry}
        unreachable={error?.isUnreachable}
        code={error?.code}
      />
    );

  const minutes =
    legal.standardCancelMinutes === 1 ? '1 minute' : `${legal.standardCancelMinutes} minutes`;
  const officer =
    legal.officerName || legal.officerDesignation || legal.officerEmail || legal.officerPhone;
  const reachable = legal.officerEmail || legal.officerPhone;

  return (
    <div className="space-y-4 pt-4">
      {/* A saved copy stays readable when a refresh fails, but its contacts may have changed: say so. */}
      {error && (
        <ErrorState
          compact
          title="Showing your saved policies"
          message="We couldn't refresh them just now, so a contact below may have changed."
          retryLabel="Retry"
          onRetry={retry}
          unreachable={error.isUnreachable}
        />
      )}
      <Section title="Cancelling an order">
        <p>
          At most cafés you can cancel for free within {minutes} of ordering, unless the café starts
          preparing it first. Some cafés give you until they start, however long that takes, and
          some don&rsquo;t allow cancelling. The order&rsquo;s page shows a Cancel order button for
          as long as you can.
        </p>
        <p>Once the food is ready, an order can&rsquo;t be cancelled.</p>
        <p>
          {maxFee > 0
            ? `When you cancel, a café may keep a fee of up to ${maxFee}% of what you paid. The cancellation line at checkout says what you get back.`
            : 'We never charge a fee for cancelling.'}
        </p>
      </Section>

      <Section title="If the café cancels">
        <p>
          If a café can&rsquo;t make your order, it cancels the whole order and you don&rsquo;t pay
          for it.
        </p>
      </Section>

      <Section title="Refunds">
        <p>
          {maxFee > 0
            ? `When the café cancels an order, you get back everything you paid for it. When you cancel, a café may keep a fee of up to ${maxFee}% of what you paid, and you get back the rest. A refund is paid the same way you paid, never as store credit.`
            : 'When an order is cancelled, you get back everything you paid for it, the same way you paid it. We never take a fee out of a refund or give it as store credit.'}
        </p>
      </Section>

      <Section title="If you don’t collect your order">
        <p>
          Your food is made for you, so please collect it soon after it&rsquo;s ready. If
          you&rsquo;re running late, tell the café.
        </p>
      </Section>

      <Section title="If something is wrong">
        <p>
          Tell the café&rsquo;s counter first: a wrong or missing item, or food that isn&rsquo;t
          right, is quickest to put right there.
        </p>
        {reachable ? (
          <p>If that doesn&rsquo;t settle it, contact our grievance officer below.</p>
        ) : (
          legal.supportEmail && <p>If that doesn&rsquo;t settle it, write to us below.</p>
        )}
      </Section>

      {officer && (
        <Section title="Grievance officer">
          <Details
            rows={[
              ['Name', legal.officerName],
              ['Designation', legal.officerDesignation],
              ['Email', legal.officerEmail && <Email address={legal.officerEmail} />],
              ['Phone', legal.officerPhone && <Phone number={legal.officerPhone} />],
            ]}
          />
          {reachable && (
            <p>
              Every complaint is acknowledged within 48 hours and resolved within one month of
              reaching the officer.
            </p>
          )}
        </Section>
      )}

      {signedIn && <OfficerComplaints />}

      {(legal.sellerName || legal.sellerAddress || legal.supportEmail) && (
        <Section title="Who runs this service">
          <Details
            rows={[
              ['Legal name', legal.sellerName],
              ['Address', legal.sellerAddress],
              ['Support', legal.supportEmail && <Email address={legal.supportEmail} />],
            ]}
          />
        </Section>
      )}

      <PoliciesLink current="policies" />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card as="section" padding="lg">
      <h2 className="text-lg font-extrabold leading-tight">{title}</h2>
      <div className="mt-2 space-y-2 wrap-anywhere text-body leading-relaxed text-muted">
        {children}
      </div>
    </Card>
  );
}

/** Label and value pairs; a detail no admin has typed in shows nothing, its label included. */
function Details({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return (
    <dl className="space-y-2">
      {rows.map(
        ([label, value]) =>
          value && (
            <div key={label}>
              <dt className="text-caption">{label}</dt>
              <dd className="font-semibold text-ink">{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

const contactClass =
  'inline-flex min-h-11 items-center rounded-control text-brand-700 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';

function Email({ address }: { address: string }) {
  return (
    <a href={`mailto:${address}`} className={contactClass}>
      {address}
    </a>
  );
}

function Phone({ number }: { number: string }) {
  return (
    <a href={`tel:${number.replace(/[^\d+]/g, '')}`} className={contactClass}>
      {number}
    </a>
  );
}
