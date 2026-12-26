import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Store } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Input } from '../../components/Input';
import { InviteLink } from '../../components/InviteLink';
import { Pill } from '../../components/Pill';
import { Skeleton } from '../../components/Skeleton';
import { TimeText } from '../../components/TimeText';
import { errorText } from '../../lib/errorText';
import {
  archiveAdminBrand,
  createBrand,
  createOwnerInvite,
  revokeOwnerInvite,
} from '../../services/admin';
import type { AdminBrand } from '../../types/api';
import { validateEmail } from '../auth/validation';
import { absoluteHref } from '../../lib/hosts';
import { VALIDATION } from '../config/fallbacks';
import { runtimeEnv } from '../../lib/runtimeEnv';
import { useNow } from '../../lib/useNow';
import { useAdminBrands } from './useAdminBrands';
import { useMfaRecheck } from './adminGate';
import { brandStatus, sortBrands } from './adminStatus';

type NewLink = { email: string; url: string };
type Link = NewLink & { brandId: string; focus?: boolean };
type Pending = { brandId: string; inviteId: string; email: string } | null;

// Stable, so the panel takes focus once, when it mounts.
const takeFocus = (panel: HTMLDivElement | null) => panel?.focus();

const message = (err: unknown) => errorText(err, 'Something went wrong.');
// On the staff host, where /join/owner lives, though this page is on admin. (absoluteHref); ManageTeam does the same.
const ownerLink = (token: string) =>
  `${absoluteHref('/join/owner', window.location, runtimeEnv.hosts)}#${token}`;

/** The Restaurants section, `/admin/restaurants`: make a restaurant, share its owner's invite link, see who owns what. */
export function Restaurants({ reloadSignal = 0 }: { reloadSignal?: number }) {
  const { data, isLoading, error, reload } = useAdminBrands();
  useMfaRecheck(error);
  // Bumped by the page when a brand's owner changed elsewhere (StagingTeam): reload, keeping any link on screen.
  useEffect(() => {
    if (reloadSignal) reload();
  }, [reloadSignal, reload]);
  // A minute is fine-grained enough to flip an invite to expired on a list an admin leaves open.
  const now = useNow(60_000).getTime();
  const [creating, setCreating] = useState(false);
  // Opening and Cancel each remove the control that had focus, so focus follows: to the name field, then back.
  const createRef = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    createRef.current?.querySelector<HTMLElement>(creating ? 'input' : 'button')?.focus();
  }, [creating]);
  const toggleCreate = (open: boolean) => {
    moveFocus.current = true;
    setErrors({});
    setCreating(open);
  };
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const [busy, setBusy] = useState(false);
  // The one-time token lives in this component's state only: never a store or browser storage.
  const [shown, setShown] = useState<Link | null>(null);
  // An owner assigned elsewhere (StagingTeam) revokes that brand's open invite: its link is dead, so hide it and
  // unlock. A brand not in the list yet (just created, list reloading) keeps its link.
  const link = shown && !data?.find((b) => b.id === shown.brandId)?.owner ? shown : null;
  const [pending, setPending] = useState<Pending>(null);
  // A chain with no owner, being archived: its name typed and a reason (archiveAdminBrand).
  const [archiving, setArchiving] = useState<AdminBrand | null>(null);
  // One invite at a time, and none while a one-time link is still on screen (rows and the create form alike): a
  // second link would replace it before the admin copied it.
  const [sending, setSending] = useState(false);
  const linkLocked = sending || link !== null;
  const [actionError, setActionError] = useState<string | null>(null);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (linkLocked) return;
    const next: { name?: string; email?: string } = {};
    if (name.trim().length < 2) next.name = 'Enter the restaurant name.';
    const problem = validateEmail(email);
    if (problem) next.email = problem;
    setErrors(next);
    if (next.name || next.email) return;
    setBusy(true);
    setActionError(null);
    let brandId: string;
    try {
      brandId = (await createBrand({ name: name.trim() })).id;
    } catch (err) {
      // The slug is made from the name, so a slug or name problem both land on the name field.
      setErrors({ name: message(err) });
      setBusy(false);
      return;
    }
    try {
      const { token } = await createOwnerInvite(brandId, email.trim());
      // The form that had focus goes: the new link takes it.
      setShown({ brandId, email: email.trim(), url: ownerLink(token), focus: true });
      setEmail('');
    } catch (err) {
      // The brand exists: it is in the list with "Invite owner", so a retry never makes a second one.
      // No link panel to take focus here, so it goes back to "New restaurant".
      moveFocus.current = true;
      setActionError(
        `The restaurant was created, but its invite was not: ${message(err)} Use "Invite owner" below.`,
      );
    }
    setName('');
    setCreating(false);
    reload();
    setBusy(false);
  }

  async function revoke() {
    if (!pending) return;
    setBusy(true);
    setActionError(null);
    try {
      await revokeOwnerInvite(pending.brandId, pending.inviteId);
      reload();
    } catch (err) {
      setActionError(message(err));
    } finally {
      setPending(null);
      setBusy(false);
    }
  }

  async function archive(reason?: string) {
    if (!archiving || reason === undefined) return;
    setBusy(true);
    setActionError(null);
    try {
      await archiveAdminBrand(archiving.id, { confirmName: archiving.name, reason });
      reload();
    } catch (err) {
      setActionError(message(err));
    } finally {
      setArchiving(null);
      setBusy(false);
    }
  }

  return (
    <section aria-label="Restaurants" className="space-y-4">
      <p className="text-sm text-muted">
        Create a restaurant, then share the link with its owner. Nothing is emailed.
      </p>

      <div ref={createRef}>
        {creating ? (
          <Card as="section" padding="lg">
            <h2 className="text-lg font-extrabold">New restaurant</h2>
            <form onSubmit={create} noValidate className="mt-3 space-y-4">
              <Input
                label="Restaurant name"
                autoComplete="off"
                value={name}
                onChange={(e) => setName(e.target.value)}
                error={errors.name}
              />
              <Input
                label="Owner email"
                type="email"
                autoComplete="off"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                error={errors.email}
              />
              <Button type="submit" fullWidth loading={busy && !pending} disabled={linkLocked}>
                Create and get link
              </Button>
              <Button variant="ghost" fullWidth disabled={busy} onClick={() => toggleCreate(false)}>
                Cancel
              </Button>
            </form>
          </Card>
        ) : (
          <Button disabled={linkLocked} onClick={() => toggleCreate(true)}>
            New restaurant
          </Button>
        )}
      </div>
      {link && (
        <div key={link.url} ref={link.focus ? takeFocus : undefined} tabIndex={-1}>
          <InviteLink email={link.email} url={link.url} onDone={() => setShown(null)} />
        </div>
      )}

      {actionError && (
        <p role="alert" className="wrap-anywhere text-sm font-semibold text-brand-700">
          {actionError}
        </p>
      )}

      {isLoading ? (
        <Card as="section" padding="lg" aria-busy aria-label="Loading restaurants">
          <Skeleton className="h-11 w-full rounded-control" />
        </Card>
      ) : error?.code === 'MFA_REQUIRED' ? null : error || !data ? ( // The page shows the second-factor step instead (pages/Admin.tsx).
        <ErrorState
          compact
          unreachable={error?.isUnreachable}
          title="Restaurants didn't load"
          message={error?.message}
          onRetry={reload}
        />
      ) : data.length === 0 ? (
        <EmptyState
          icon={Store}
          tone="neutral"
          title="No restaurants yet"
          description="Create the first one above."
        />
      ) : (
        <ul className="space-y-3">
          {sortBrands(data, now).map((brand) => (
            <BrandRow
              key={brand.id}
              brand={brand}
              now={now}
              locked={busy || linkLocked}
              onSending={setSending}
              onLink={(next) => {
                setShown({ ...next, brandId: brand.id });
                setActionError(null);
                reload();
              }}
              onRevoke={(inviteId, inviteEmail) =>
                setPending({ brandId: brand.id, inviteId, email: inviteEmail })
              }
              onArchive={() => setArchiving(brand)}
            />
          ))}
        </ul>
      )}

      {archiving && (
        <ConfirmSheet
          title="Archive this restaurant?"
          text={`${archiving.name} closes for good, with its brand template, and its owner invite stops working. Its order and payment records are kept. Every branch must be archived first (Stores).`}
          confirmLabel="Archive"
          confirmWord={archiving.name}
          reasonMax={VALIDATION.store.statusReasonMax}
          busy={busy}
          onConfirm={(reason) => void archive(reason)}
          onCancel={() => setArchiving(null)}
        />
      )}

      {pending && (
        <ConfirmSheet
          title="Revoke this invite?"
          text={`The link for ${pending.email} stops working.`}
          confirmLabel="Revoke"
          busy={busy}
          onConfirm={revoke}
          onCancel={() => setPending(null)}
        />
      )}
    </section>
  );
}

function BrandRow({
  brand,
  now,
  locked,
  onSending,
  onLink,
  onRevoke,
  onArchive,
}: {
  brand: AdminBrand;
  now: number;
  locked: boolean;
  onSending: (sending: boolean) => void;
  onLink: (link: NewLink) => void;
  onRevoke: (inviteId: string, email: string) => void;
  /** Offered for a chain with no owner (an owned one is its owner's to delete). */
  onArchive: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const invite = brand.invite;
  const status = brandStatus(brand, now);
  const expired = status.label === 'Invite expired';

  async function sendInvite(to: string) {
    setBusy(true);
    onSending(true);
    setError(null);
    try {
      const { token } = await createOwnerInvite(brand.id, to);
      onLink({ email: to, url: ownerLink(token) });
      setOpen(false);
      setEmail('');
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
      onSending(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const problem = validateEmail(email);
    if (problem) return setError(problem);
    if (locked) return;
    void sendInvite(email.trim());
  }

  return (
    <li>
      <Card padding="lg">
        <div className="flex items-start justify-between gap-3">
          <p className="wrap-anywhere min-w-0 font-semibold">{brand.name}</p>
          <Pill tone={status.tone}>{status.label}</Pill>
        </div>
        <p className="text-caption text-muted">
          {brand.branchCount} {brand.branchCount === 1 ? 'branch' : 'branches'}
        </p>
        {brand.status === 'ARCHIVED' ? null : brand.owner ? (
          <p className="wrap-anywhere mt-2 text-sm">
            Owner: {brand.owner.name} ({brand.owner.email})
          </p>
        ) : invite ? (
          <div className="mt-2 space-y-2">
            <p className="wrap-anywhere text-sm">
              {expired ? 'Invite for' : 'Invite open for'} {invite.email},{' '}
              {expired ? 'expired' : 'expires'} <TimeText iso={invite.expiresAt} withDay />
            </p>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                loading={busy}
                disabled={locked}
                onClick={() => void sendInvite(invite.email)}
              >
                New link
              </Button>
              <Button
                variant="ghost-danger"
                aria-label={`Revoke invite for ${invite.email}`}
                onClick={() => onRevoke(invite.id, invite.email)}
              >
                Revoke
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-2 space-y-2">
            {open ? (
              <form onSubmit={submit} noValidate className="space-y-3">
                <Input
                  label="Owner email"
                  type="email"
                  autoComplete="off"
                  inputMode="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  error={error ?? undefined}
                />
                <Button type="submit" loading={busy} disabled={locked}>
                  Create link
                </Button>
              </form>
            ) : (
              <Button variant="secondary" disabled={locked} onClick={() => setOpen(true)}>
                Invite owner
              </Button>
            )}
          </div>
        )}
        {brand.status !== 'ARCHIVED' && !brand.owner && (
          <Button
            variant="ghost-danger"
            className="mt-2"
            aria-label={`Archive ${brand.name}`}
            disabled={locked}
            onClick={onArchive}
          >
            Archive
          </Button>
        )}
        {error && !open && (
          <p role="alert" className="mt-2 text-sm font-semibold text-brand-700">
            {error}
          </p>
        )}
      </Card>
    </li>
  );
}
