import { useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  BadgeCheck,
  Bell,
  ChevronRight,
  LayoutDashboard,
  LogOut,
  Mail,
  Phone,
  ReceiptText,
  ScrollText,
  Settings,
  UserRound,
} from 'lucide-react';
import { Button, ButtonLink } from '../components/Button';
import { Card } from '../components/Card';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { EmptyState } from '../components/EmptyState';
import { PoliciesLink } from '../components/PoliciesLink';
import { currentSessionEpoch, selectUser, useAuthStore } from '../features/auth/authStore';
import { DeleteAccount } from '../features/auth/DeleteAccount';
import { ApiError } from '../services/api';
import { leaveStore } from '../services/manage';
import type { User } from '../types/api';
import { worksAStore } from '../features/auth/roles';
import { APP_COMMIT, APP_VERSION } from '../lib/appVersion';
import { cn } from '../lib/cn';
import { initialOf } from '../lib/format';
import { currentSection, hrefFor } from '../lib/hosts';
import { runtimeEnv } from '../lib/runtimeEnv';
import { APP_TITLE } from '../config/app';
import { PhoneSheet } from '../features/auth/PhoneSheet';
import { VerifyEmailSheet } from '../features/auth/VerifyEmailSheet';
import { ChangeEmailSheet } from '../features/auth/ChangeEmailSheet';
import { PushSwitch } from '../features/notifications/PushSwitch';
import { WhatsAppSwitch } from '../features/whatsapp/WhatsAppSwitch';

export function ProfilePage() {
  const user = useAuthStore(selectUser);
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const { pathname, state } = useLocation();
  // Order history is a customer page: from staff or admin it would leave the host.
  const customer = currentSection(pathname, window.location, runtimeEnv.hosts) === 'customer';
  // Lives here, not in YourStores: a refusal's re-read can leave no stores, and the message must outlive the list.
  const [leaveError, setLeaveError] = useState<string | null>(null);
  // 'verify' proves the number already saved; 'change' asks for another.
  const [editingPhone, setEditingPhone] = useState<false | 'change' | 'verify'>(false);
  const [emailSheet, setEmailSheet] = useState<'verify' | 'change' | null>(null);
  const [emailNotice, setEmailNotice] = useState<string | null>(null);
  const openEmailSheet = (sheet: 'verify' | 'change') => {
    setEmailNotice(null);
    setEmailSheet(sheet);
  };

  if (!user) {
    const deleted = (state as { accountDeleted?: boolean } | null)?.accountDeleted === true;
    return (
      <EmptyState
        icon={UserRound}
        title={deleted ? 'Your account has been deleted' : "You're not signed in"}
        description={
          deleted
            ? 'Your details are gone. You can create a new account at any time.'
            : 'Sign in to see your profile, track orders and check out faster.'
        }
        action={
          <>
            <ButtonLink to="/login?next=%2Fprofile" size="lg">
              Sign in
            </ButtonLink>
            <ButtonLink to="/register" variant="ghost">
              Create an account
            </ButtonLink>
          </>
        }
      />
    );
  }

  function handleLogout() {
    logout();
    navigate('/', { replace: true });
  }

  return (
    <div className="space-y-4 pt-4 animate-fade-up">
      <Card padding="lg">
        {/* Wraps at large text: beside the 4rem avatar the name was squeezed to a letter at 200%. */}
        <div className="flex flex-wrap items-center gap-4">
          <span className="grid h-16 w-16 shrink-0 place-items-center rounded-full bg-brand-50 text-2xl font-extrabold text-brand-700">
            {initialOf(user.name)}
          </span>
          <div className="min-w-0 flex-1 basis-32">
            <h2 className="truncate text-xl font-extrabold">{user.name}</h2>
            {user.role !== 'CUSTOMER' && (
              <span className="mt-1 inline-block rounded-full bg-surface-2 px-2 py-0.5 text-2xs font-bold uppercase tracking-wider text-muted">
                {user.role === 'ADMIN' ? 'Admin' : 'Staff'}
              </span>
            )}
          </div>
        </div>
        <dl className="mt-5 space-y-3 border-t border-line/70 pt-5 text-body">
          <div className="flex items-center gap-3">
            <dt className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-2 text-muted">
              <Mail className="h-4 w-4" aria-hidden />
              <span className="sr-only">Email</span>
            </dt>
            <dd className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3">
              {/* Wraps, never truncates: at 200% text the badge would leave the address a few letters. */}
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 wrap-anywhere">{user.email}</span>
                {user.emailVerified && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-success-50 px-2 py-0.5 text-2xs font-bold uppercase tracking-wider text-success-700">
                    <BadgeCheck className="h-3.5 w-3.5" aria-hidden />
                    Verified
                  </span>
                )}
              </span>
              <span className="flex flex-wrap justify-end">
                {!user.emailVerified && (
                  <Button
                    variant="ghost"
                    aria-label="Verify email"
                    onClick={() => openEmailSheet('verify')}
                  >
                    Verify
                  </Button>
                )}
                <Button
                  variant="ghost"
                  aria-label="Change email"
                  onClick={() => openEmailSheet('change')}
                >
                  Change
                </Button>
              </span>
            </dd>
          </div>
          <div className="flex items-center gap-3">
            <dt className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-2 text-muted">
              <Phone className="h-4 w-4" aria-hidden />
              <span className="sr-only">Phone</span>
            </dt>
            <dd
              className={cn(
                'flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3',
                user.phone ? 'tabular-nums' : 'text-muted',
              )}
            >
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 wrap-anywhere">{user.phone ?? 'No phone added'}</span>
                {user.phone && user.phoneVerified && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-success-50 px-2 py-0.5 text-2xs font-bold uppercase tracking-wider text-success-700">
                    <BadgeCheck className="h-3.5 w-3.5" aria-hidden />
                    Verified
                  </span>
                )}
              </span>
              <span className="flex flex-wrap justify-end">
                {/* An admin never verifies a phone (one may share a number with a customer). */}
                {user.phone && !user.phoneVerified && user.role !== 'ADMIN' && (
                  <Button
                    variant="ghost"
                    aria-label="Verify phone number"
                    onClick={() => setEditingPhone('verify')}
                  >
                    Verify
                  </Button>
                )}
                <Button
                  variant="ghost"
                  aria-label={user.phone ? 'Change phone number' : 'Add a phone number'}
                  onClick={() => setEditingPhone('change')}
                >
                  {user.phone ? 'Change' : 'Add'}
                </Button>
              </span>
            </dd>
          </div>
        </dl>
        {emailNotice && (
          <p role="status" className="mt-3 wrap-anywhere text-sm font-semibold text-success-700">
            {emailNotice}
          </p>
        )}
        {editingPhone && (
          <PhoneSheet
            phone={user.phone}
            title={editingPhone === 'verify' ? 'Verify your phone number' : undefined}
            onClose={() => setEditingPhone(false)}
          />
        )}
        {emailSheet === 'verify' && (
          <VerifyEmailSheet
            email={user.email}
            onVerified={() => {
              setEmailSheet(null);
              setEmailNotice('Your email is verified.');
            }}
            onClose={() => setEmailSheet(null)}
          />
        )}
        {emailSheet === 'change' && (
          <ChangeEmailSheet
            email={user.email}
            onChanged={(email) => {
              setEmailSheet(null);
              setEmailNotice(`Your email is now ${email}.`);
            }}
            onClose={() => setEmailSheet(null)}
          />
        )}
      </Card>

      {(user.memberships.length > 0 || leaveError) && (
        <YourStores memberships={user.memberships} error={leaveError} onError={setLeaveError} />
      )}

      <Card padding="none" className="overflow-hidden">
        {customer && (
          <ProfileRow
            to="/orders"
            icon={<ReceiptText className="h-5 w-5" aria-hidden />}
            label="Order history"
          />
        )}
        <ProfileRow
          to="/notifications"
          icon={<Bell className="h-5 w-5" aria-hidden />}
          label="Notifications"
          className={customer ? 'border-t border-line/70' : undefined}
        />
        <PushSwitch />
        <WhatsAppSwitch />
        <ProfileRow
          to="/policies"
          icon={<ScrollText className="h-5 w-5" aria-hidden />}
          label="Policies and contact"
          className="border-t border-line/70"
        />
        {worksAStore(user) && (
          <ProfileRow
            to={hrefFor('/staff', window.location, runtimeEnv.hosts)}
            icon={<LayoutDashboard className="h-5 w-5" aria-hidden />}
            label="Staff dashboard"
            className="border-t border-line/70"
          />
        )}
        {user.role === 'ADMIN' && (
          <ProfileRow
            to={hrefFor('/admin', window.location, runtimeEnv.hosts)}
            icon={<Settings className="h-5 w-5" aria-hidden />}
            label="Admin dashboard"
            className="border-t border-line/70"
          />
        )}
      </Card>

      <Button
        variant="secondary"
        fullWidth
        size="lg"
        onClick={handleLogout}
        className="hover:text-cancel-700"
        iconLeft={<LogOut className="h-5 w-5" aria-hidden />}
      >
        Log out
      </Button>

      <DeleteAccount />

      {/* Policies and contact is a row above; the foot carries the two documents that are not. */}
      <PoliciesLink current="policies" />

      {/* Tells support which build a customer runs; staging builds share a version, the commit tells them apart. */}
      <p className="text-center text-xs text-hint">
        {APP_TITLE} v{APP_VERSION} ({APP_COMMIT.slice(0, 7)})
      </p>
    </div>
  );
}

type Membership = User['memberships'][number];

/** The stores this account works at, each with a way to leave it (the owner's brands are not memberships). */
function YourStores({
  memberships,
  error,
  onError,
}: {
  memberships: Membership[];
  error: string | null;
  onError: (message: string | null) => void;
}) {
  const removeMembership = useAuthStore((s) => s.removeMembership);
  const hydrate = useAuthStore((s) => s.hydrate);
  const [leaving, setLeaving] = useState<Membership | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    const store = leaving;
    if (!store) return;
    setBusy(true);
    onError(null);
    // A sign-out or another sign-in while the request is out must not drop this store from the new account.
    const epoch = currentSessionEpoch();
    try {
      await leaveStore(store.storeId);
      removeMembership(store.storeId, epoch);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Something went wrong.');
      // A lost reply may have left the store anyway, or a manager removed this account already: read it again so
      // the list shows what the server holds instead of a store every Leave refuses.
      void hydrate();
    } finally {
      setBusy(false);
      // Back may have closed this sheet and another one opened meanwhile: close only this one.
      setLeaving((open) => (open === store ? null : open));
    }
  }

  return (
    <Card as="section" padding="lg" aria-labelledby="your-stores">
      <h2 id="your-stores" className="text-lg font-extrabold">
        Your stores
      </h2>
      <ul className="mt-2 divide-y divide-line/70">
        {memberships.map((m) => (
          <li key={m.storeId} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="wrap-anywhere font-semibold">{m.storeName}</p>
              <p className="text-caption text-muted">
                {m.role === 'MANAGER' ? 'Manager' : 'Staff'}
              </p>
            </div>
            <Button
              variant="ghost-danger"
              aria-label={`Leave ${m.storeName}`}
              onClick={() => setLeaving(m)}
            >
              Leave
            </Button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-2 text-sm font-semibold text-brand-700">
          {error}
        </p>
      )}
      {leaving && (
        <ConfirmSheet
          title={`Leave ${leaving.storeName}?`}
          text="You lose its orders and tools at once. A manager can invite you back."
          confirmLabel="Leave"
          busy={busy}
          onConfirm={confirm}
          onCancel={() => setLeaving(null)}
        />
      )}
    </Card>
  );
}

interface ProfileRowProps {
  to: string;
  icon: ReactNode;
  label: string;
  className?: string;
}

function ProfileRow({ to, icon, label, className }: ProfileRowProps) {
  return (
    <Link
      to={to}
      className={cn(
        'flex h-16 items-center gap-3 px-5 text-body font-semibold transition-colors hover:bg-surface-2 active:bg-line/60',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus',
        className,
      )}
    >
      <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-50 text-brand-600">
        {icon}
      </span>
      <span className="flex-1">{label}</span>
      <ChevronRight className="h-5 w-5 text-muted" aria-hidden />
    </Link>
  );
}
